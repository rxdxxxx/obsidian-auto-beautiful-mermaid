import {
  App,
  editorLivePreviewField,
  loadMermaid,
  MarkdownPostProcessorContext,
  MarkdownView,
  Platform,
  Plugin,
  PluginSettingTab,
  requireApiVersion,
  setIcon,
  Setting,
  type SettingDefinitionItem,
} from "obsidian";
import { renderMermaidSVG, renderMermaidSVGAsync } from "beautiful-mermaid";
import elkLayouts from "@mermaid-js/layout-elk";
import {
  render as renderPeleSvg,
  supports as peleSupports,
  type RenderOptions,
} from "pele";
import { EditorState, RangeSetBuilder, StateField } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, WidgetType } from "@codemirror/view";

import {
  DIAGRAM_VIEW_TYPE,
  DiagramView,
  isDiagramMode,
  isDiagramRenderer,
  type DiagramMode,
  type DiagramRenderer,
  type DiagramViewState,
} from "./diagram-view";

/**
 * Diagram type keywords that beautiful-mermaid fully supports.
 * Compared lowercased against the first token of a code block.
 */
const BEAUTIFUL_SUPPORTED = new Set<string>([
  "graph",
  "flowchart",
  "statediagram",
  "statediagram-v2",
  "sequencediagram",
  "classdiagram",
  "erdiagram",
  "xychart",
  "xychart-beta",
]);

/**
 * Priority for our code block processor. A smaller (more negative) value runs
 * earlier. Obsidian registers all post-processors in one array sorted ascending
 * by sortOrder; the native mermaid renderer is a post-processor with no sortOrder
 * (effective 0). Because the code-block wrapper synchronously replaces the
 * `<pre>` with our element *before* calling our handler, a sortOrder < 0
 * deterministically removes `code.language-mermaid` from the subtree before the
 * native post-processor (0) ever scans for it — in the first pass and in every
 * invalidation-rebuild pass. This ordering, not any post-hoc DOM mutation, is
 * what guarantees we are never double-rendered.
 */
const PROCESSOR_PRIORITY = -200;

/** CSS variables passed to beautiful-mermaid so diagrams follow the Obsidian theme. */
const BEAUTIFUL_OPTIONS = {
  bg: "var(--background-primary)",
  fg: "var(--text-normal)",
  transparent: true,
} as const;

/**
 * Pele renders synchronously and colors itself from CSS variables (see
 * styles.css), so the only render-time option needed is the link allowlist.
 * `obsidian` is added so `click A "obsidian://..."` node links work in a vault;
 * pele already drops `javascript:` and other unsafe schemes.
 */
const PELE_OPTIONS: RenderOptions = {
  linkSchemes: ["http", "https", "mailto", "tel", "obsidian"],
  imageSchemes: ["http", "https"],
};

type HostPele = Pick<typeof import("pele"), "supports" | "render">;

export type ViewMode = DiagramMode | "source";
export type RendererMode = DiagramRenderer;
export type PreferredRenderer = DiagramRenderer;

export const DEFAULT_MODE: ViewMode = "beautiful";
const DEFAULT_PREFERRED_RENDERER: PreferredRenderer = "beautiful";

const MODE_LABELS: Record<ViewMode, string> = {
  beautiful: "Beautiful",
  pele: "Pele",
  system: "System",
  mermaid: "Mermaid.js",
  elk: "Mermaid.js (ELK)",
  all: "All",
  source: "Source",
};

const LEGACY_OPTIONS = {
  beautiful: "Beautiful (beautiful-mermaid)",
  pele: "Pele (bundled)",
  system: "System (built-in Mermaid)",
};

const HOST_PELE_OPTIONS = {
  beautiful: "Beautiful (beautiful-mermaid)",
  system: "System (Pele)",
  mermaid: "Mermaid.js (original renderer)",
  elk: MODE_LABELS.elk,
};

const ELK_TYPES = new Set([
  "flowchart", "graph", "flowchart-elk", "classdiagram", "classdiagram-v2",
  "statediagram", "statediagram-v2", "erdiagram", "requirement", "requirementdiagram",
]);

// Keep the toolbar synchronous without initializing Mermaid.js until a diagram needs it.
const MERMAID_JS_TYPES = new Set([
  ...BEAUTIFUL_SUPPORTED, "classdiagram-v2", "flowchart-elk", "gantt", "pie", "info",
  "journey", "gitgraph", "mindmap", "timeline", "quadrantchart", "requirement", "requirementdiagram",
  "c4context", "c4container", "c4component", "c4dynamic", "c4deployment",
  "sankey", "sankey-beta", "packet", "packet-beta", "block", "block-beta", "kanban",
  "architecture", "architecture-beta", "radar-beta", "treemap", "treemap-beta", "venn-beta",
  "ishikawa", "ishikawa-beta", "wardley-beta", "cynefin-beta", "treeview-beta", "swimlane-beta",
  "railroad-beta", "railroad-ebnf-beta", "railroad-abnf-beta", "railroad-peg-beta", "eventmodeling",
]);

/** Persisted plugin settings. */
export interface PluginSettings {
  preferredRenderer: PreferredRenderer;
}

export const DEFAULT_SETTINGS: PluginSettings = {
  preferredRenderer: DEFAULT_PREFERRED_RENDERER,
};

export default class AutoBeautifulMermaidPlugin extends Plugin {
  /**
   * Per-block view mode, remembered for the session and keyed by fence source
   * (see {@link modeKey}). Survives Live Preview widget rebuilds and Reading View
   * section re-renders triggered by unrelated edits; reset to Beautiful when the
   * note (and thus the plugin's in-memory map) is reopened.
   *
   * Keying by source means two blocks with byte-identical source in the same note
   * share one entry, so they toggle together — an accepted, rare trade-off (no
   * positional id is available across both render surfaces). See design D5.
   */
  private readonly modeStore = new Map<string, ViewMode>();

  /** Obsidian's built-in mermaid engine, loaded once via {@link loadMermaid}. */
  private mermaidInstance?: Promise<MermaidEngine>;

  private readonly usesHostPele = requireApiVersion("1.15.0");
  private hostPele?: HostPele;
  private mermaidJs?: Promise<typeof import("mermaid")["default"]>;
  private mermaidJsTheme?: "dark" | "default";

  get rendererOptions(): Record<string, string> {
    return this.usesHostPele ? HOST_PELE_OPTIONS : LEGACY_OPTIONS;
  }

  private renderId = 0;

  /** Persisted settings; see {@link PluginSettings}. */
  settings: PluginSettings = { ...DEFAULT_SETTINGS };

  async onload(): Promise<void> {
    if (this.usesHostPele) {
      // loadMermaid exposes window.pele. A transient failure is retried by the System slot.
      await this.loadMermaidEngine().catch(() => undefined);
    }
    await this.loadSettings();
    this.addSettingTab(new AutoBeautifulMermaidSettingTab(this.app, this));

    // Reading View: one processor for the `mermaid` fence language. We take over
    // EVERY mermaid block (no type-based delegation), so Obsidian's native
    // PostProcessor never auto-renders any block — this is what prevents one
    // fence producing multiple diagrams. The diagram type only decides the
    // block's default mode and which options the picker offers.
    this.registerMarkdownCodeBlockProcessor(
      "mermaid",
      (source, el, ctx) => this.handleMermaid(source, el, ctx),
      PROCESSOR_PRIORITY,
    );

    // Live Preview: a CodeMirror extension that replaces every mermaid fence with
    // the same toggleable container while the cursor is outside it.
    this.registerEditorExtension(createMermaidEditorExtension(this));

    // Pop-out viewer opened from a block's toolbar (see openDiagram).
    this.registerView(
      DIAGRAM_VIEW_TYPE,
      (leaf) =>
        new DiagramView(
          leaf,
          (slot, source, renderer) => this.renderDiagramInto(slot, source, renderer),
          (source, mode) => this.diagramState(source, mode),
        ),
    );
  }

  /**
   * Open a snapshot of a block in the pan/zoom viewer: a pop-out window on
   * desktop, a new tab on mobile (which has no pop-out windows). The pane keeps
   * only the source and mode, and renders the diagram itself.
   */
  async openDiagram(source: string, mode: DiagramMode): Promise<void> {
    const { workspace } = this.app;
    const leaf = Platform.isDesktopApp ? workspace.openPopoutLeaf() : workspace.getLeaf("tab");
    await leaf.setViewState({
      type: DIAGRAM_VIEW_TYPE,
      active: true,
      state: { source, mode },
    });
  }

  private modesFor(source: string): readonly ViewMode[] {
    const supports = this.usesHostPele ? (this.hostPele?.supports ?? isPeleSupportedType) : undefined;
    return allowedModes(source, supports);
  }

  private diagramState(source: string, mode: DiagramMode): DiagramViewState {
    const modes = this.modesFor(source);
    if (mode === "all" && modes.includes("all")) {
      return { source, mode, renderers: modes.filter(isDiagramRenderer) };
    }
    return { source, mode: defaultModeFor(modes, mode === "all" ? "system" : mode) };
  }

  /** Render `source` with the chosen engine into `slot` (used by the viewer pane). */
  async renderDiagramInto(
    slot: HTMLElement,
    source: string,
    renderer: DiagramRenderer,
  ): Promise<void> {
    await this.renderersFor(source, false)[renderer](slot);
  }

  /**
   * Current mode for a block: the remembered mode if it is still valid for this
   * diagram type, otherwise the type's default (Beautiful for supported types,
   * System for unsupported ones). Clamping matters because the set of modes a
   * block offers depends on its type (see {@link allowedModes}).
   */
  getMode(source: string, allowed = this.modesFor(source)): ViewMode {
    const stored = this.modeStore.get(modeKey(source));
    return stored && allowed.includes(stored)
      ? stored
      : defaultModeFor(allowed, this.settings.preferredRenderer);
  }

  /** Remember a block's chosen mode for the session. */
  setMode(source: string, mode: ViewMode): void {
    this.modeStore.set(modeKey(source), mode);
  }

  /** Read persisted settings, falling back to defaults for unknown values. */
  async loadSettings(): Promise<void> {
    const stored = (await this.loadData()) as Partial<PluginSettings> | null;
    const preferred = stored?.preferredRenderer;
    if (isDiagramRenderer(preferred) && preferred in this.rendererOptions) {
      this.settings = { preferredRenderer: preferred };
    } else if (preferred === "pele" || preferred === "mermaid" || preferred === "elk") {
      this.settings = { preferredRenderer: "system" };
    } else {
      this.settings = { ...DEFAULT_SETTINGS };
    }
  }

  /** Persist settings. */
  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    // Defaults changed: forget per-block overrides so every open view adopts the
    // new default on its next rebuild instead of keeping the old choice.
    this.modeStore.clear();
    this.refreshViews();
  }

  /**
   * Re-mount every open markdown view. Reading View needs an explicit
   * `previewMode.rerender`; Live Preview rebuilds its decorations because
   * `updateOptions` reconfigures the CodeMirror extensions we registered.
   */
  private refreshViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view as MarkdownView;
      if (view.getMode() === "preview") view.previewMode.rerender(true);
    }
    this.app.workspace.updateOptions();
  }

  /**
   * Reading View entry point for a `mermaid` fence. Every block is owned: mount
   * the toggleable container. The type only selects the default mode and picker options.
   *
   * No re-entry guard is needed: neither renderer goes through Obsidian's markdown
   * pipeline, so this handler is never re-invoked recursively.
   */
  private async handleMermaid(
    source: string,
    el: HTMLElement,
    _ctx: MarkdownPostProcessorContext,
  ): Promise<void> {
    await this.mountBlock(el, source, false).ready;
  }

  private mountBlock(host: HTMLElement, source: string, sync: boolean) {
    const modes = this.modesFor(source);
    return mountMermaidBlock({
      host,
      source,
      modes,
      systemLabel: this.usesHostPele ? HOST_PELE_OPTIONS.system : MODE_LABELS.system,
      getMode: () => this.getMode(source, modes),
      setMode: (mode) => this.setMode(source, mode),
      renderers: this.renderersFor(source, sync),
      openDiagram: (mode) => void this.openDiagram(source, mode),
    });
  }

  /** Renderer callbacks for the modes a block can offer. */
  private renderersFor(
    source: string,
    sync: boolean,
  ): Record<RendererMode, (slot: HTMLElement) => void | Promise<void>> {
    return {
      beautiful: (slot) => this.renderBeautifulInto(slot, source, sync),
      pele: (slot) => this.renderPeleInto(slot, source),
      system: (slot) => this.renderSystemInto(slot, source),
      mermaid: (slot) => this.renderMermaidJsInto(slot, source),
      elk: (slot) => this.renderMermaidJsInto(slot, source, "elk"),
    };
  }

  /**
   * Render a single fence into a Live Preview widget host.
   *
   * The beautiful path is synchronous here (`renderMermaidSVG`) because a
   * WidgetType's `toDOM()` must return immediately; the System slot still renders
   * asynchronously (via {@link loadMermaid}) and fills in when ready.
   */
  renderWidget(source: string): HTMLElement {
    // CodeMirror hands toDOM() no parent and inserts the return value itself,
    // so the host must be created DETACHED. The ambient global createDiv()
    // (enhance.js: window.createDiv → createEl("div") with no parent) leaves
    // the element unattached — unlike doc.createDiv(), whose parent=this
    // would throw once the document has a root element.
    const host = createDiv();
    this.mountBlock(host, source, true);
    return host;
  }

  private async renderBeautifulInto(slot: HTMLElement, source: string, sync: boolean): Promise<void> {
    try {
      // Beautiful expects the diagram declaration first, including in comparisons with hand-drawn Mermaid.js.
      const body = this.usesHostPele ? diagramBody(source) : source;
      const svg = sync
        ? renderMermaidSVG(body, BEAUTIFUL_OPTIONS)
        : await renderMermaidSVGAsync(body, BEAUTIFUL_OPTIONS);
      appendBeautiful(slot, svg);
    } catch (error) {
      renderError(slot, "beautiful-mermaid", error, source);
    }
  }

  /**
   * Pele render, used by both surfaces: `render` is synchronous and DOM-free, so
   * Reading View does not need the async wrapper beautiful-mermaid requires.
   */
  private renderPeleInto(slot: HTMLElement, source: string): void {
    try {
      const { svg } = renderPeleSvg(source, { ...PELE_OPTIONS });
      appendPele(slot, svg);
    } catch (error) {
      renderError(slot, "pele", error, source);
    }
  }

  /**
   * Load Obsidian's built-in mermaid engine once and cache the promise. If the
   * load rejects we clear the cache so a later render retries — caching a rejected
   * promise would otherwise poison every future System render for the session.
   */
  private loadMermaidEngine(): Promise<MermaidEngine> {
    if (!this.mermaidInstance) {
      this.mermaidInstance = Promise.resolve(loadMermaid()).then(
        (engine) => {
          if (this.usesHostPele) {
            const win = this.app.workspace.containerEl.ownerDocument.defaultView as
              (Window & { pele?: HostPele }) | null;
            this.hostPele = win?.pele;
          }
          return engine as MermaidEngine;
        },
        (error) => {
          this.mermaidInstance = undefined;
          throw error;
        },
      );
    }
    return this.mermaidInstance;
  }

  /**
   * Render the System view with Obsidian's own mermaid engine and inject the SVG
   * directly. Crucially this never emits a `code.language-mermaid` node, so
   * Obsidian's section-level mermaid PostProcessor has nothing to scan and cannot
   * draw a second diagram (the no-double-render invariant). On failure (e.g. a
   * syntax error) show our error box, like the Beautiful path.
   */
  private async renderSystemInto(slot: HTMLElement, source: string): Promise<void> {
    try {
      const mermaid = await this.loadMermaidEngine();
      if (this.hostPele) {
        appendPele(slot, this.hostPele.render(source, PELE_OPTIONS).svg);
        return;
      }
      const id = `abm-sys-${this.renderId++}`;
      const result = await mermaid.render(id, source);
      const svg = typeof result === "string" ? result : result?.svg;
      if (!svg) throw new Error("mermaid.render returned no SVG");
      appendSvg(slot, svg);
    } catch (error) {
      renderError(slot, "system", error, source);
    }
  }

  private async renderMermaidJsInto(
    slot: HTMLElement,
    source: string,
    mode: "mermaid" | "elk" = "mermaid",
  ): Promise<void> {
    try {
      this.mermaidJs ??= import("mermaid").then(({ default: engine }) => {
        engine.registerLayoutLoaders(elkLayouts);
        return engine;
      });
      const mermaid = await this.mermaidJs;
      const theme = slot.ownerDocument.body.classList.contains("theme-dark") ? "dark" : "default";
      if (this.mermaidJsTheme !== theme) {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          suppressErrorRendering: true,
          theme,
        });
        this.mermaidJsTheme = theme;
      }
      // A final per-diagram directive overrides only the layout, including during parallel All renders.
      const definition = mode === "elk" ? source + '\n%%{init: {"layout":"elk"}}%%' : source;
      const { svg } = await mermaid.render(`abm-js-${this.renderId++}`, definition);
      appendSvg(slot, svg);
    } catch (error) {
      renderError(slot, MODE_LABELS[mode], error, source);
    }
  }
}

/** The subset of Obsidian's built-in mermaid engine we use. */
interface MermaidEngine {
  render(id: string, source: string): Promise<{ svg?: string } | string>;
}

/**
 * Mount a toggleable mermaid block into `host`.
 *
 * Builds a mode picker from `opts.modes` above the view slots. Only the
 * reachable slots are created: the Beautiful slot exists (and renders eagerly)
 * only when `beautiful`/`all` is offered — so an unsupported type, whose modes
 * are `[system, source]`, never invokes `renderBeautiful` and never produces a
 * wasted error box. The System view renders lazily on first switch to
 * System/All and is cached. Visibility is driven by the `data-mode` attribute
 * (see styles.css), so switching modes never re-renders an already-built view.
 *
 * Returns the container plus a `ready` promise that resolves once the eager
 * Beautiful render settles (a resolved no-op when there is no Beautiful slot) —
 * Reading View awaits it so tests and downstream passes observe a populated slot;
 * Live Preview ignores it.
 */
export function mountMermaidBlock(opts: MermaidBlockOptions): {
  container: HTMLElement;
  ready: Promise<void>;
} {
  const { host, source, modes } = opts;
  // Clear any pre-existing children (e.g. the <pre><code class="language-mermaid">
  // that Obsidian injects into `el` before calling our code-block processor).
  // Leaving it would give the native mermaid PostProcessor something to scan
  // and render a second, bare diagram alongside ours.
  // Use standard DOM (not Obsidian's `.empty()`) so this works in jsdom tests too.
  while (host.firstChild) host.removeChild(host.firstChild);

  const container = host.createDiv({ cls: "abm-block" });
  const bar = container.createDiv({ cls: "abm-toolbar" });
  const select = bar.createEl("select", {
    cls: "dropdown abm-mode-select",
    attr: { "aria-label": "Diagram view" },
  });
  for (const mode of modes) {
    select.createEl("option", {
      attr: { value: mode },
      text: mode === "system" ? (opts.systemLabel ?? MODE_LABELS.system) : MODE_LABELS[mode],
    });
  }
  const views = container.createDiv({ cls: "abm-views" });

  const rendererSlots = new Map(
    modes.filter(isDiagramRenderer).map((mode) => [
      mode,
      views.createDiv({ cls: `abm-view abm-view-${mode}` }),
    ] as const),
  );
  const sourceSlot = views.createDiv({ cls: "abm-view abm-view-source" });

  // Source view: NEVER carries `language-mermaid`, so a stray rebuild can never
  // let the native post-processor render it.
  const pre = sourceSlot.createEl("pre");
  pre.createEl("code", { cls: "abm-source-code", text: source });

  const rendered = new Set<RendererMode>();

  const ensureRendered = async (mode: RendererMode): Promise<void> => {
    const slot = rendererSlots.get(mode);
    if (!slot || rendered.has(mode)) return;
    rendered.add(mode);
    await opts.renderers[mode]?.(slot);
  };

  const apply = async (mode: ViewMode): Promise<void> => {
    container.dataset.mode = mode;
    select.value = mode;
    if (mode === "all") await Promise.all(Array.from(rendererSlots.keys(), ensureRendered));
    else if (mode !== "source") await ensureRendered(mode);
  };

  // Let the native picker open without moving CodeMirror's cursor into the fence.
  select.addEventListener("mousedown", (event) => event.stopPropagation());
  select.addEventListener("change", () => {
    const mode = modes[select.selectedIndex];
    if (mode) {
      opts.setMode(mode);
      void apply(mode);
    }
  });

  if (opts.openDiagram) {
    const openDiagram = opts.openDiagram;
    bar.createDiv({ cls: "abm-toolbar-sep" });
    const button = bar.createEl("button", { cls: "abm-toolbar-open" });
    button.setAttribute("type", "button");
    button.setAttribute("aria-label", "Open in new window");
    setIcon(button, "maximize-2");
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => {
      const mode = container.dataset.mode;
      if (isDiagramMode(mode)) openDiagram(mode);
    });
  }

  return { container, ready: apply(opts.getMode()) };
}

/** Options for {@link mountMermaidBlock}. */
export interface MermaidBlockOptions {
  /** Element to render the block into. */
  host: HTMLElement;
  /** The mermaid fence source (declaration + body). */
  source: string;
  systemLabel?: string;
  /** Toolbar and slot display order. */
  modes: readonly ViewMode[];
  /** Read the block's current mode. */
  getMode: () => ViewMode;
  /** Persist the block's chosen mode. */
  setMode: (mode: ViewMode) => void;
  renderers: Partial<Record<RendererMode, (slot: HTMLElement) => void | Promise<void>>>;
  /** Open the shown view in the pop-out viewer. When omitted, no button is shown. */
  openDiagram?: (mode: DiagramMode) => void;
}

/**
 * Whether beautiful-mermaid supports this fence's diagram type.
 *
 * We take over EVERY mermaid block regardless; this only selects the block's
 * default mode and the picker's options (see {@link defaultModeFor} and
 * {@link allowedModes}).
 */
export function isSupportedType(source: string): boolean {
  const type = extractDiagramType(source);
  return type !== null && BEAUTIFUL_SUPPORTED.has(type);
}

/**
 * Whether pele can draw this fence. Its own detection throws on nothing, but we
 * still guard: a renderer probe must never break mounting.
 */
export function isPeleSupportedType(source: string): boolean {
  try {
    return peleSupports(source);
  } catch {
    return false;
  }
}

/**
 * The mode a block starts in: the preferred renderer when it can draw this type,
 * otherwise System when available, then another supported renderer.
 */
export function defaultModeFor(
  sourceOrModes: string | readonly ViewMode[],
  preferred: PreferredRenderer = DEFAULT_PREFERRED_RENDERER,
): DiagramRenderer {
  const modes = typeof sourceOrModes === "string" ? allowedModes(sourceOrModes) : sourceOrModes;
  if (modes.includes(preferred)) return preferred;
  if (modes.includes("system")) return "system";
  return modes.find(isDiagramRenderer) ?? "system";
}

export function allowedModes(
  source: string,
  hostSupports?: (source: string) => boolean,
): readonly ViewMode[] {
  const modes: ViewMode[] = [];
  const type = extractDiagramType(source);
  if (type && BEAUTIFUL_SUPPORTED.has(type)) modes.push("beautiful");
  if (hostSupports) {
    if (hostSupports(source)) modes.push("system");
    const keyword = type?.split(/[:;]/, 1)[0];
    if (keyword && MERMAID_JS_TYPES.has(keyword)) modes.push("mermaid");
    if (keyword && ELK_TYPES.has(keyword)) modes.push("elk");
    // Keep the host's error message accessible for unrecognized source.
    if (modes.length === 0) modes.push("system");
  } else {
    if (isPeleSupportedType(source)) modes.push("pele");
    modes.push("system");
  }
  if (modes.length >= 2) modes.push("all");
  modes.push("source");
  return modes;
}

/** Key under which a block's mode is remembered: the trimmed fence source. */
export function modeKey(source: string): string {
  return source.trim();
}

/** Render an SVG string into a freshly-created `.abm-beautiful` container in `slot`. */
export function appendBeautiful(slot: HTMLElement, svg: string): void {
  appendRendered(slot, svg, "abm-beautiful");
}

/** Render an SVG string into a freshly-created `.abm-pele` container in `slot`. */
export function appendPele(slot: HTMLElement, svg: string): void {
  appendRendered(slot, svg, "abm-pele");
}

function appendRendered(slot: HTMLElement, svg: string, rendererClass: string): void {
  const container = slot.createDiv({ cls: `abm-container ${rendererClass}` });
  appendSvg(container, svg);
}

/**
 * Extract the diagram-type keyword from a mermaid code block.
 *
 * Skips YAML frontmatter (`---` … `---`), directive lines (`%%{...}%%` / `%%`),
 * and blank lines, then returns the lowercased first whitespace-delimited token
 * of the first meaningful line (e.g. "flowchart TD" -> "flowchart",
 * "stateDiagram-v2" -> "statediagram-v2"). Returns null if nothing is found.
 */
export function extractDiagramType(source: string): string | null {
  return diagramBody(source).match(/^\S+/)?.[0].toLowerCase() ?? null;
}

function diagramBody(source: string): string {
  let offset = 0;
  let inFrontmatter = false;
  for (const rawLine of source.split("\n")) {
    const line = rawLine.trim();
    if (line === "---") inFrontmatter = !inFrontmatter;
    else if (!inFrontmatter && line && !line.startsWith("%%")) return source.slice(offset).trimStart();
    offset += rawLine.length + 1;
  }
  return "";
}

/**
 * Parse an SVG string and append it to `host` as a real DOM node.
 *
 * Prefers a strict `image/svg+xml` parse (DOMParser + importNode, rather than
 * `innerHTML = svg`) to avoid the HTML parser's quirks with SVG/namespaced
 * markup and to keep the node bound to the host's owner document — which
 * matters inside Obsidian's editor surfaces where the host may live in a
 * detached or foreign document context.
 *
 * Mermaid 11 labels routinely contain HTML-ish fragments (`<br>` without the
 * XML self-closing slash, `<p>` wrappers inside `<foreignObject>`), which are
 * illegal in XML but exactly what Obsidian's own renderer tolerates via
 * innerHTML. When the strict parse fails, fall back to the HTML parser and
 * pull out the `<svg>` element it recovers — so valid diagrams whose labels
 * merely use HTML line breaks still render instead of erroring.
 *
 * Throws only if neither parse yields an `<svg>` element.
 */
export function appendSvg(host: HTMLElement, svg: string): void {
  const parser = new DOMParser();
  const parsed = parser.parseFromString(svg, "image/svg+xml");
  let svgElement: Element | null = null;

  if (
    parsed.documentElement.nodeName.toLowerCase() === "svg" &&
    !parsed.querySelector("parsererror")
  ) {
    svgElement = parsed.documentElement;
  } else {
    // HTML parser: recovers foreignObject content the XML parser rejects.
    const recovered = parser.parseFromString(svg, "text/html").querySelector("svg");
    if (recovered) svgElement = recovered;
  }

  if (!svgElement) {
    throw new Error("Mermaid renderer returned invalid SVG");
  }

  const doc = host.ownerDocument ?? activeDocument;
  host.appendChild(doc.importNode(svgElement, true));
}

/** Render an error box with the engine name, the error message, and the raw source. */
export function renderError(
  el: HTMLElement,
  engine: string,
  error: unknown,
  source: string,
): void {
  const message = error instanceof Error ? error.message : String(error);

  const box = el.createDiv({ cls: "abm-error" });
  box.createDiv({
    cls: "abm-error-title",
    text: `Auto Beautiful Mermaid — ${engine} failed to render this diagram`,
  });
  box.createDiv({ cls: "abm-error-message", text: message });

  const pre = box.createEl("pre");
  pre.createEl("code", { text: source });
}

/** A located mermaid fenced code block within the editor document. */
export interface MermaidFence {
  /** Document offset of the opening fence line. */
  from: number;
  /** Document offset just past the closing fence line. */
  to: number;
  /** The mermaid source between the fences (declaration + body). */
  source: string;
}

/**
 * Scan raw document text for fenced ```mermaid code blocks.
 *
 * Recognises both backtick and tilde fences and requires the closing fence to
 * use the same marker character as the opener. Returns one entry per block with
 * its document range and inner source, in document order.
 */
export function findMermaidFences(docText: string): MermaidFence[] {
  const fences: MermaidFence[] = [];
  // Leading indentation is spaces/tabs only — `\s*` would greedily swallow the
  // preceding newline and push `from` onto the wrong line.
  const fencePattern = /^([ \t]*)(`{3,}|~{3,})[ \t]*([A-Za-z0-9_-]+)?[^\n\r]*$/gm;
  let opening: { from: number; marker: string } | null = null;
  let match: RegExpExecArray | null;

  while ((match = fencePattern.exec(docText)) != null) {
    const marker = match[2] ?? "";
    const language = (match[3] ?? "").toLowerCase();
    const lineEnd = docText.indexOf("\n", match.index);
    const afterLine = lineEnd === -1 ? docText.length : lineEnd + 1;

    if (!opening) {
      if (language === "mermaid") {
        opening = { from: match.index, marker: marker[0] ?? "`" };
      }
      continue;
    }

    // A closing fence must use the same marker character as its opener.
    if ((marker[0] ?? "`") !== opening.marker) continue;

    const sourceStart = docText.indexOf("\n", opening.from);
    const source =
      sourceStart === -1
        ? ""
        : docText.slice(sourceStart + 1, match.index).replace(/\n$/, "");

    fences.push({ from: opening.from, to: afterLine, source });
    opening = null;
  }

  return fences;
}

/** Whether any selection range overlaps the [from, to] document span. */
export function selectionIntersects(state: EditorState, from: number, to: number): boolean {
  return state.selection.ranges.some((range) => range.from <= to && range.to >= from);
}

/** WidgetType that renders a mermaid fence inside the Live Preview editor. */
class MermaidEditorWidget extends WidgetType {
  constructor(
    private readonly plugin: AutoBeautifulMermaidPlugin,
    private readonly source: string,
  ) {
    super();
  }

  eq(other: MermaidEditorWidget): boolean {
    return this.source === other.source;
  }

  toDOM(): HTMLElement {
    return this.plugin.renderWidget(this.source);
  }

  ignoreEvent(event: Event): boolean {
    // Toolbar clicks are handled entirely by the widget's own listeners; letting
    // them reach CodeMirror would drop the cursor into the fence, rebuild the
    // decoration, and destroy this widget before the click fires. Everything
    // else passes through so the cursor can still be placed by clicking the
    // (hidden) fence area.
    return event.target instanceof HTMLElement &&
      event.target.closest(".abm-toolbar") != null;
  }
}

/**
 * Build the StateField that decorates every mermaid fence with a toggleable
 * widget in Live Preview. A fence is left as plain source whenever a selection
 * range intersects it, so editing the block shows the underlying code.
 */
export function createMermaidEditorExtension(
  plugin: AutoBeautifulMermaidPlugin,
): StateField<DecorationSet> {
  const buildDecorations = (state: EditorState): DecorationSet => {
    // Only act in Live Preview; the legacy source mode has no widgets.
    if (!state.field(editorLivePreviewField, false)) return Decoration.none;

    const builder = new RangeSetBuilder<Decoration>();
    const docText = state.doc.toString();

    for (const fence of findMermaidFences(docText)) {
      // Take over every mermaid fence (the widget's toolbar offers the type's
      // modes); leaving any to the built-in widget would reintroduce duplicate
      // rendering.
      if (selectionIntersects(state, fence.from, fence.to)) continue;

      builder.add(
        fence.from,
        fence.from,
        Decoration.widget({
          block: true,
          side: -1,
          widget: new MermaidEditorWidget(plugin, fence.source),
        }),
      );
      builder.add(fence.from, fence.to, Decoration.replace({ block: true }));
    }

    return builder.finish();
  };

  return StateField.define<DecorationSet>({
    create: buildDecorations,
    update: (_decorations, transaction) => buildDecorations(transaction.state),
    provide: (stateField) => EditorView.decorations.from(stateField),
  });
}

/** Settings tab: picks the renderer a block starts in. */
class AutoBeautifulMermaidSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private readonly plugin: AutoBeautifulMermaidPlugin,
  ) {
    super(app, plugin);
  }

  /** Declarative definition: what Obsidian 1.13+ renders and searches. */
  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      {
        name: "Default renderer",
        desc: this.description,
        control: {
          type: "dropdown",
          key: "preferredRenderer",
          defaultValue: DEFAULT_PREFERRED_RENDERER,
          options: this.plugin.rendererOptions,
        },
      },
    ];
  }

  /** Imperative fallback for Obsidian versions without the declarative API. */
  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName("Default renderer")
      .setDesc(this.description)
      .addDropdown((dropdown) => {
        for (const [value, label] of Object.entries(this.plugin.rendererOptions)) {
          dropdown.addOption(value, label);
        }
        dropdown.setValue(this.plugin.settings.preferredRenderer);
        dropdown.onChange((value) => void this.setControlValue("preferredRenderer", value));
      });
  }

  getControlValue(key: string): unknown {
    return key === "preferredRenderer" ? this.plugin.settings.preferredRenderer : undefined;
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    if (key !== "preferredRenderer") return;
    if (!isDiagramRenderer(value) || !(value in this.plugin.rendererOptions)) return;
    this.plugin.settings.preferredRenderer = value;
    await this.plugin.saveSettings();
  }

  private readonly description =
    "Which renderer new mermaid blocks start in. The per-block toolbar still overrides it, " +
    "and unsupported types use an available renderer.";
}
