import { ItemView, type ViewStateResult, type WorkspaceLeaf } from "obsidian";

import { attachPanZoom, type PanZoomController } from "./panzoom";

/** View type id registered with Obsidian's workspace. */
export const DIAGRAM_VIEW_TYPE = "abm-diagram";

export type DiagramRenderer = "beautiful" | "pele" | "system" | "mermaid" | "elk";

/** What the pop-out shows: one engine's render, or all of them stacked like the note. */
export type DiagramMode = DiagramRenderer | "all";

/** Whether `value` names a mode the viewer can display. */
export function isDiagramMode(value: unknown): value is DiagramMode {
  return value === "all" || isDiagramRenderer(value);
}

/** Whether `value` names a renderer the viewer can render. */
export function isDiagramRenderer(value: unknown): value is DiagramRenderer {
  return value === "beautiful" || value === "pele" || value === "system" || value === "mermaid" || value === "elk";
}

/**
 * What the pane remembers. Obsidian persists it in `.obsidian/workspace.json`,
 * so a pop-out restored after a restart re-renders from the saved source —
 * a snapshot of the fence when it was opened, not a live link to the note.
 */
export type DiagramViewState =
  | { source: string; mode: DiagramRenderer }
  | { source: string; mode: "all"; renderers: DiagramRenderer[] };

/** Renders `source` with `renderer` into `slot`; surfaces its own errors in-slot. */
export type RenderInto = (
  slot: HTMLElement,
  source: string,
  renderer: DiagramRenderer,
) => Promise<void>;

function isSavedDiagram(state: unknown): state is { source: string; mode: DiagramMode } {
  if (typeof state !== "object" || state === null) return false;
  const { source, mode } = state as Record<string, unknown>;
  return typeof source === "string" && isDiagramMode(mode);
}

/**
 * Pane showing one mermaid diagram with pan & zoom. Opened in a pop-out window
 * from a block's toolbar (see AutoBeautifulMermaidPlugin.openDiagram).
 */
export class DiagramView extends ItemView {
  private diagram: DiagramViewState | null = null;
  private panZoom?: PanZoomController;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly renderInto: RenderInto,
    private readonly resolveState: (source: string, mode: DiagramMode) => DiagramViewState,
  ) {
    super(leaf);
  }

  getViewType(): string {
    return DIAGRAM_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Mermaid diagram";
  }

  getIcon(): string {
    return "workflow";
  }

  getState(): Record<string, unknown> {
    return this.diagram ? { ...this.diagram } : {};
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    this.diagram = isSavedDiagram(state)
      ? this.resolveState(state.source, state.mode)
      : null;
    await this.draw();
    await super.setState(state, result);
  }

  onResize(): void {
    this.panZoom?.refit();
  }

  async onClose(): Promise<void> {
    this.teardown();
  }

  private teardown(): void {
    this.panZoom?.destroy();
    this.panZoom = undefined;
    this.contentEl.empty();
  }

  private async draw(): Promise<void> {
    this.teardown();
    if (!this.diagram) {
      this.contentEl.createDiv({
        cls: "abm-diagram-empty",
        text: "This diagram is no longer available.",
      });
      return;
    }

    const viewport = this.contentEl.createDiv({ cls: "abm-diagram-viewport" });
    const stage = viewport.createDiv({ cls: "abm-diagram-stage" });
    const { source, mode } = this.diagram;
    const renderers = mode === "all" ? this.diagram.renderers : [mode];
    await Promise.all(
      renderers.map((renderer) =>
        this.renderInto(
          stage.createDiv({ cls: `abm-diagram-part abm-diagram-part-${renderer}` }),
          source,
          renderer,
        ),
      ),
    );
    if (viewport.parentElement !== this.contentEl) return;
    for (const svg of Array.from(stage.querySelectorAll("svg"))) sizeToViewBox(svg);
    this.panZoom = attachPanZoom(viewport, stage);
  }
}

/**
 * Give an SVG its intrinsic viewBox size. Mermaid emits `width="100%"` (plus an
 * inline max-width), which collapses inside the shrink-to-fit stage; explicit
 * pixel dimensions let the stage measure the diagram and scale it freely.
 */
function sizeToViewBox(svg: SVGSVGElement): void {
  const box = svg.getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
  if (!box || box.length !== 4 || box.some((n) => !Number.isFinite(n))) return;
  const [, , width, height] = box;
  if (width <= 0 || height <= 0) return;
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  // Mermaid caps the SVG with an inline max-width, which would beat any
  // stylesheet rule (the store forbids `!important`).
  const style = svg.getAttribute("style");
  if (style) {
    const kept = style
      .split(";")
      .map((declaration) => declaration.trim())
      .filter((declaration) => declaration && !/^max-width\s*:/i.test(declaration));
    if (kept.length > 0) svg.setAttribute("style", kept.join("; "));
    else svg.removeAttribute("style");
  }
}
