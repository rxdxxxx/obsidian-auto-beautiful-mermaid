import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import { renderMermaidSVG, renderMermaidSVGAsync } from "beautiful-mermaid";
import { render as renderPeleSvg } from "pele";
import * as obsidian from "obsidian";

import { DIAGRAM_VIEW_TYPE, type DiagramView } from "./diagram-view";
import AutoBeautifulMermaidPlugin, {
  allowedModes,
  appendSvg,
  DEFAULT_MODE,
  defaultModeFor,
  extractDiagramType,
  findMermaidFences,
  isSupportedType,
  modeKey,
  mountMermaidBlock,
  renderError,
  type ViewMode,
} from "./main";

/** Full option set for a type every renderer can draw. */
const SUPPORTED_MODES: ViewMode[] = ["beautiful", "pele", "system", "all", "source"];
/** Option set for a type only pele and System can draw. */
const UNSUPPORTED_MODES: ViewMode[] = ["pele", "system", "all", "source"];

// Test-only controls on the obsidian mock (not in the real obsidian types).
const { __setMermaidRender, __failNextLoad, __loadMermaidCalls, __resetMermaid } =
  obsidian as unknown as {
    __setMermaidRender: (
      fn: (id: string, source: string) => Promise<{ svg?: string } | string>,
    ) => void;
    __failNextLoad: (times?: number) => void;
    __loadMermaidCalls: () => number;
    __resetMermaid: () => void;
  };

// --- External dependency mocks -------------------------------------------------

vi.mock("beautiful-mermaid", () => ({
  renderMermaidSVG: vi.fn(),
  renderMermaidSVGAsync: vi.fn(),
}));

// Only `render` is mocked: `supports` runs the real detector so the mode sets
// under test reflect what pele actually accepts.
vi.mock("pele", async (importOriginal) => {
  const actual = await importOriginal<typeof import("pele")>();
  return { ...actual, render: vi.fn() };
});

vi.mock("mermaid", () => ({
  default: {
    registerLayoutLoaders: vi.fn(),
    initialize: vi.fn(),
    render: vi.fn(async () => ({ svg: '<svg id="original-mermaid"></svg>' })),
  },
}));

const renderBeautiful = renderMermaidSVGAsync as unknown as Mock;
const renderBeautifulSync = renderMermaidSVG as unknown as Mock;
const renderPele = renderPeleSvg as unknown as Mock;

/** Build a fresh plugin instance for a render call. */
function makePlugin(): AutoBeautifulMermaidPlugin {
  // The mocked Plugin base class takes (app, manifest) and ignores them.
  return new AutoBeautifulMermaidPlugin({} as never, {} as never);
}

/** Reach the plugin's private members at runtime for white-box assertions. */
function internals(plugin: AutoBeautifulMermaidPlugin): {
  handleMermaid: (s: string, e: HTMLElement, c: unknown) => Promise<void>;
  renderSystemInto: (slot: HTMLElement, source: string) => Promise<void>;
} {
  return plugin as unknown as never;
}

/** Settle the lazily-fired async System render after a mount/click. */
async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

/** Drive a single mermaid code block through the plugin's Reading View router. */
async function route(
  plugin: AutoBeautifulMermaidPlugin,
  source: string,
  el: HTMLElement,
): Promise<void> {
  await internals(plugin).handleMermaid(source, el, { sourcePath: "note.md" });
}

function chooseMode(root: HTMLElement, mode: ViewMode): void {
  const select = root.querySelector("select")!;
  select.value = mode;
  expect(select.value).toBe(mode);
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

function offeredModes(root: HTMLElement): string[] {
  return Array.from(root.querySelectorAll("option"), (option) => option.value);
}

/** A minimal mutable mode holder for direct controller tests. */
function modeHolder(initial: ViewMode = DEFAULT_MODE): {
  getMode: () => ViewMode;
  setMode: (m: ViewMode) => void;
  current: () => ViewMode;
} {
  let mode = initial;
  return { getMode: () => mode, setMode: (m) => (mode = m), current: () => mode };
}

beforeEach(() => {
  renderBeautiful.mockReset();
  renderBeautifulSync.mockReset();
  renderPele.mockReset();
  renderPele.mockReturnValue({ svg: '<svg id="pele-output">x</svg>', type: "flowchart" });
  __resetMermaid();
});

// --- extractDiagramType --------------------------------------------------------

describe("extractDiagramType", () => {
  it.each([
    ["graph TD", "graph"],
    ["flowchart LR", "flowchart"],
    ["stateDiagram-v2", "statediagram-v2"],
    ["sequenceDiagram", "sequencediagram"],
    ["classDiagram", "classdiagram"],
    ["erDiagram", "erdiagram"],
    ["xychart-beta", "xychart-beta"],
  ])("reads the lowercased type from %j", (source, expected) => {
    expect(extractDiagramType(source)).toBe(expected);
  });

  it("skips leading blank lines before the declaration", () => {
    expect(extractDiagramType("\n\n   \nflowchart TD\n  A --> B")).toBe("flowchart");
  });

  it("skips %% directive lines before the declaration", () => {
    const source = "%%{init: {'theme':'dark'}}%%\n%% a comment\nsequenceDiagram\n  A->>B: hi";
    expect(extractDiagramType(source)).toBe("sequencediagram");
  });

  it("skips a YAML frontmatter block before the declaration", () => {
    const source = "---\ntitle: My Diagram\nconfig:\n  theme: forest\n---\ngraph LR\n  X --> Y";
    expect(extractDiagramType(source)).toBe("graph");
  });

  it("returns null for an empty string", () => {
    expect(extractDiagramType("")).toBeNull();
  });

  it("returns null when only comments and blank lines are present", () => {
    expect(extractDiagramType("\n%% just a comment\n   \n%%{init: {}}%%\n")).toBeNull();
  });
});

// --- isSupportedType / modeKey -------------------------------------------------

describe("isSupportedType", () => {
  it.each([
    "graph TD\n A-->B",
    "flowchart LR\n A-->B",
    "stateDiagram\n [*]-->S",
    "stateDiagram-v2\n [*]-->S",
    "sequenceDiagram\n A->>B: hi",
    "classDiagram\n class A",
    "erDiagram\n A ||--o{ B : has",
    "xychart\n title T",
    "xychart-beta\n title T",
  ])("is true for supported type %j", (source) => {
    expect(isSupportedType(source)).toBe(true);
  });

  it.each(["gantt\n title G", "pie\n \"A\": 10", "timeline\n title T", "mindmap\n root"])(
    "is false for unsupported type %j",
    (source) => {
      expect(isSupportedType(source)).toBe(false);
    },
  );

  it("is false when no type can be extracted", () => {
    expect(isSupportedType("\n%% only a comment\n  \n")).toBe(false);
  });
});

describe("modeKey", () => {
  it("keys on the trimmed source so surrounding whitespace does not split a block", () => {
    expect(modeKey("  flowchart TD\n A-->B  ")).toBe("flowchart TD\n A-->B");
    expect(modeKey("flowchart TD\n A-->B")).toBe(modeKey("\nflowchart TD\n A-->B\n"));
  });
});

// --- Reading View routing (handleMermaid) --------------------------------------

describe("Reading View routing", () => {
  const SUPPORTED = "flowchart TD\n  A --> B";

  it("mounts a toggleable container for a supported type and renders Beautiful eagerly", async () => {
    renderBeautiful.mockResolvedValue("<svg id=\"ok\">x</svg>");
    const plugin = makePlugin();
    const el = document.createElement("div");

    await route(plugin, SUPPORTED, el);

    expect(el.querySelector(".abm-block")).not.toBeNull();
    expect(renderBeautiful).toHaveBeenCalledTimes(1);
    expect(el.querySelector(".abm-beautiful svg")).not.toBeNull();
    // System is lazy: not loaded until the reader switches to it.
    expect(__loadMermaidCalls()).toBe(0);
  });

  it.each([
    ["gantt", "gantt\n  title A Gantt"],
    ["pie", "pie\n  title Pie\n  \"A\" : 10"],
    ["timeline", "timeline\n  title History"],
    ["mindmap", "mindmap\n  root((center))"],
  ])("owns type %s (no beautiful-mermaid support): container, default System, no Beautiful option", async (_label, source) => {
    const plugin = makePlugin();
    const el = document.createElement("div");

    await route(plugin, source, el);
    await flush();

    // Full takeover: a container is mounted (no delegation to native PP).
    const container = el.querySelector(".abm-block") as HTMLElement;
    expect(container).not.toBeNull();
    expect(container.dataset.mode).toBe("system");
    // Beautiful is never invoked for unsupported types (no wasted throw).
    expect(renderBeautiful).not.toHaveBeenCalled();
    expect(el.querySelector(".abm-view-beautiful")).toBeNull();
    // Pele draws these types, so it is offered (with All = Pele + System);
    // Beautiful is not.
    expect(offeredModes(el)).toEqual(["pele", "system", "all", "source"]);
    // System default → native render via loadMermaid, SVG injected into the slot,
    // and crucially NO code.language-mermaid anywhere.
    expect(__loadMermaidCalls()).toBe(1);
    expect((el.querySelector(".abm-view-system") as HTMLElement).querySelector("svg")).not.toBeNull();
    expect(el.querySelectorAll("code.language-mermaid").length).toBe(0);
  });

  it("owns a block with no extractable type (default System)", async () => {
    const plugin = makePlugin();
    const el = document.createElement("div");

    await route(plugin, "\n%% only a comment\n   \n", el);
    await flush();

    expect((el.querySelector(".abm-block") as HTMLElement).dataset.mode).toBe("system");
    expect(renderBeautiful).not.toHaveBeenCalled();
    expect(__loadMermaidCalls()).toBe(1);
  });
});

// --- No-double-render invariant ------------------------------------------------

describe("no-double-render invariant", () => {
  const SUPPORTED = "flowchart TD\n  A --> B";

  /** Stand-in for Obsidian's native PP scan. */
  const nativeScanCount = (root: HTMLElement): number =>
    root.querySelectorAll("code.language-mermaid").length;

  it("an owned block in Beautiful mode exposes zero native-renderable nodes", async () => {
    renderBeautiful.mockResolvedValue("<svg>ok</svg>");
    const plugin = makePlugin();
    const el = document.createElement("div");

    await route(plugin, SUPPORTED, el);

    expect(el.querySelector(".abm-block")).not.toBeNull();
    expect(nativeScanCount(el)).toBe(0);
    // Source view uses a neutral class, never language-mermaid.
    expect(el.querySelector(".abm-view-source code.abm-source-code")).not.toBeNull();
  });

  it("is idempotent: a rebuild pass yields the same zero-node result", async () => {
    renderBeautiful.mockResolvedValue("<svg>ok</svg>");
    const plugin = makePlugin();

    const first = document.createElement("div");
    await route(plugin, SUPPORTED, first);
    const second = document.createElement("div"); // simulate rebuild from cached HTML
    await route(plugin, SUPPORTED, second);

    expect(nativeScanCount(first)).toBe(0);
    expect(nativeScanCount(second)).toBe(0);
    expect(second.querySelector(".abm-block")).not.toBeNull();
  });

  it("System output is confined to the System slot and emits no code.language-mermaid", async () => {
    renderBeautiful.mockResolvedValue("<svg>ok</svg>");
    __setMermaidRender(async () => ({ svg: '<svg id="sys">x</svg>' }));
    const plugin = makePlugin();
    const el = document.createElement("div");

    await route(plugin, SUPPORTED, el);
    chooseMode(el, "system");
    await flush();

    const systemSlot = el.querySelector(".abm-view-system") as HTMLElement;
    expect(systemSlot.querySelector("svg#sys")).not.toBeNull();
    // The injected SVG is the ONLY system render, and there is no native-scannable
    // node anywhere in the block.
    expect(nativeScanCount(el)).toBe(0);
  });
});

// --- System render via loadMermaid ---------------------------------------------

describe("renderSystemInto (loadMermaid)", () => {
  it("loads mermaid, renders, and injects the SVG into the slot", async () => {
    __setMermaidRender(async (id) => ({ svg: `<svg id="${id}">x</svg>` }));
    const plugin = makePlugin();
    const slot = document.createElement("div");

    await internals(plugin).renderSystemInto(slot, "timeline\n title T");

    expect(__loadMermaidCalls()).toBe(1);
    expect(slot.querySelector("svg")).not.toBeNull();
    expect(slot.querySelector("code.language-mermaid")).toBeNull();
  });

  it("loads mermaid at most once across multiple System renders (cached)", async () => {
    const plugin = makePlugin();
    await internals(plugin).renderSystemInto(document.createElement("div"), "timeline\n a");
    await internals(plugin).renderSystemInto(document.createElement("div"), "gantt\n b");

    expect(__loadMermaidCalls()).toBe(1);
  });

  it("accepts a bare-string render result", async () => {
    __setMermaidRender(async () => "<svg id=\"bare\">x</svg>");
    const plugin = makePlugin();
    const slot = document.createElement("div");

    await internals(plugin).renderSystemInto(slot, "pie\n title P");

    expect(slot.querySelector("svg#bare")).not.toBeNull();
  });

  it("shows an error box in the slot when mermaid.render rejects", async () => {
    __setMermaidRender(async () => {
      throw new Error("mermaid boom");
    });
    const plugin = makePlugin();
    const slot = document.createElement("div");

    await internals(plugin).renderSystemInto(slot, "pie\n bad");

    const errorBox = slot.querySelector(".abm-error");
    expect(errorBox).not.toBeNull();
    expect((errorBox as HTMLElement).textContent).toContain("mermaid boom");
  });

  it("does not poison the cache when the first load fails — a later render retries", async () => {
    __failNextLoad(1); // first loadMermaid() rejects
    const plugin = makePlugin();

    const slot1 = document.createElement("div");
    await internals(plugin).renderSystemInto(slot1, "timeline\n a");
    expect(slot1.querySelector(".abm-error")).not.toBeNull(); // first attempt errored

    const slot2 = document.createElement("div");
    await internals(plugin).renderSystemInto(slot2, "timeline\n a");
    expect(slot2.querySelector("svg")).not.toBeNull(); // retried and succeeded
    expect(__loadMermaidCalls()).toBe(2); // not stuck on a cached rejection
  });
});

// --- mountMermaidBlock controller ----------------------------------------------

describe("mountMermaidBlock", () => {
  const SOURCE = "flowchart TD\n  A --> B";

  it("defaults to Beautiful, renders it eagerly, and renders System lazily", async () => {
    const host = document.createElement("div");
    const renderB = vi.fn();
    const renderS = vi.fn();
    const mode = modeHolder();

    const { container, ready } = mountMermaidBlock({
      host,
      source: SOURCE,
      modes: SUPPORTED_MODES,
      getMode: mode.getMode,
      setMode: mode.setMode,
      renderers: { beautiful: renderB, system: renderS },
    });
    await ready;

    expect(container.dataset.mode).toBe("beautiful");
    expect(renderB).toHaveBeenCalledTimes(1);
    expect(renderS).not.toHaveBeenCalled();
    const select = container.querySelector("select")!;
    expect(select.value).toBe("beautiful");
    expect(select.getAttribute("aria-label")).toBe("Diagram view");
  });

  it("switches modes: System renders once and is cached across later switches", () => {
    const host = document.createElement("div");
    const renderS = vi.fn();
    const mode = modeHolder();

    const { container } = mountMermaidBlock({
      host,
      source: SOURCE,
      modes: SUPPORTED_MODES,
      getMode: mode.getMode,
      setMode: mode.setMode,
      renderers: { beautiful: vi.fn(), pele: vi.fn(), system: renderS },
    });

    chooseMode(container, "system");
    expect(container.dataset.mode).toBe("system");
    expect(mode.current()).toBe("system");
    expect(renderS).toHaveBeenCalledTimes(1);

    chooseMode(container, "all");
    expect(container.dataset.mode).toBe("all");
    expect(renderS).toHaveBeenCalledTimes(1); // cached, not re-rendered

    chooseMode(container, "source");
    expect(container.dataset.mode).toBe("source");
  });

  it("the Source view carries no language-mermaid class", () => {
    const host = document.createElement("div");
    mountMermaidBlock({
      host,
      source: SOURCE,
      modes: SUPPORTED_MODES,
      getMode: () => "source",
      setMode: vi.fn(),
      renderers: { beautiful: vi.fn(), system: vi.fn() },
    });

    expect(host.querySelector(".abm-view-source code.abm-source-code")?.textContent).toBe(SOURCE);
    expect(host.querySelector("code.language-mermaid")).toBeNull();
  });

  it("restores a remembered mode on (re)mount, rendering every view eagerly for All", () => {
    const host = document.createElement("div");
    const renderS = vi.fn();
    const renderP = vi.fn();

    const { container } = mountMermaidBlock({
      host,
      source: SOURCE,
      modes: SUPPORTED_MODES,
      getMode: () => "all",
      setMode: vi.fn(),
      renderers: { beautiful: vi.fn(), pele: renderP, system: renderS },
    });

    expect(container.dataset.mode).toBe("all");
    expect(renderP).toHaveBeenCalledTimes(1);
    expect(renderS).toHaveBeenCalledTimes(1);
  });

  it("offers only the given modes: no Beautiful slot/render when Beautiful is absent", () => {
    const host = document.createElement("div");
    const renderB = vi.fn();
    const renderS = vi.fn();

    const { container } = mountMermaidBlock({
      host,
      source: "gantt\n  title G",
      modes: UNSUPPORTED_MODES,
      getMode: () => "system",
      setMode: vi.fn(),
      renderers: { beautiful: renderB, pele: vi.fn(), system: renderS },
    });

    expect(container.dataset.mode).toBe("system");
    expect(container.querySelector(".abm-view-beautiful")).toBeNull();
    expect(renderB).not.toHaveBeenCalled(); // never invoked → no wasted throw
    expect(renderS).toHaveBeenCalledTimes(1); // System default renders eagerly
    expect(offeredModes(container)).toEqual(["pele", "system", "all", "source"]);
  });

  it("All renders only the renderers that appear in the picker", () => {
    const host = document.createElement("div");
    const renderB = vi.fn();
    const renderP = vi.fn();
    const renderS = vi.fn();

    const { container } = mountMermaidBlock({
      host,
      source: "gantt\n  title G",
      modes: UNSUPPORTED_MODES,
      getMode: () => "all",
      setMode: vi.fn(),
      renderers: { beautiful: renderB, pele: renderP, system: renderS },
    });

    expect(container.dataset.mode).toBe("all");
    expect(container.querySelector(".abm-view-beautiful")).toBeNull();
    expect(renderB).not.toHaveBeenCalled();
    expect(renderP).toHaveBeenCalledTimes(1);
    expect(renderS).toHaveBeenCalledTimes(1);
  });
});

// --- per-type default mode & option set ----------------------------------------

describe("defaultModeFor / allowedModes / getMode clamping", () => {
  it("types both engines draw offer every mode, defaulting to Beautiful", () => {
    expect(defaultModeFor("flowchart TD\n A-->B")).toBe("beautiful");
    expect(allowedModes("flowchart TD\n A-->B")).toEqual([
      "beautiful",
      "pele",
      "system",
      "all",
      "source",
    ]);
  });

  it("preferring pele moves the default without changing the option set", () => {
    expect(defaultModeFor("flowchart TD\n A-->B", "pele")).toBe("pele");
    expect(defaultModeFor("gantt\n title G", "pele")).toBe("pele");
  });

  it("preferring a renderer that cannot draw the type falls back to System", () => {
    // beautiful-mermaid cannot draw gantt.
    expect(defaultModeFor("gantt\n title G", "beautiful")).toBe("system");
    // Neither can draw a type pele does not detect.
    expect(defaultModeFor("zenuml\n A->B", "pele")).toBe("system");
    expect(defaultModeFor("gantt\n title G", "system")).toBe("system");
  });

  it("types only pele draws offer Pele and All (Pele + System), but not Beautiful", () => {
    expect(allowedModes("gantt\n title G")).toEqual(["pele", "system", "all", "source"]);
  });

  it("getMode clamps a remembered mode to the type's allowed set", () => {
    const plugin = makePlugin();
    const gantt = "gantt\n  title G";

    // A mode not offered by this type (e.g. a stale 'beautiful') falls back to
    // the type default rather than being honored.
    plugin.setMode(gantt, "beautiful");
    expect(plugin.getMode(gantt)).toBe("system");

    // A valid remembered mode is honored.
    plugin.setMode(gantt, "source");
    expect(plugin.getMode(gantt)).toBe("source");
  });

  it("getMode returns the type default when nothing is remembered", () => {
    const plugin = makePlugin();
    expect(plugin.getMode("flowchart TD\n A-->B")).toBe("beautiful");
    expect(plugin.getMode("pie\n \"A\": 1")).toBe("system");
  });
});

// --- beautiful-mermaid render path ---------------------------------------------

describe("beautiful-mermaid render path", () => {
  it("renders the SVG into an .abm-beautiful container on success", async () => {
    const svg = "<svg id=\"beautiful-output\">content</svg>";
    renderBeautiful.mockResolvedValue(svg);
    const plugin = makePlugin();
    const el = document.createElement("div");

    await route(plugin, "flowchart TD\n  A --> B", el);

    const container = el.querySelector(".abm-beautiful");
    expect(container).not.toBeNull();
    expect((container as HTMLElement).innerHTML).toContain("beautiful-output");
    expect(el.querySelector(".abm-error")).toBeNull();
  });

  it("renders an .abm-error box with engine, message and source on failure", async () => {
    renderBeautiful.mockRejectedValue(new Error("beautiful boom"));
    const plugin = makePlugin();
    const el = document.createElement("div");
    const source = "flowchart TD\n  A --> B";

    await route(plugin, source, el);

    const errorBox = el.querySelector(".abm-error");
    expect(errorBox).not.toBeNull();
    const text = (errorBox as HTMLElement).textContent ?? "";
    expect(text).toContain("beautiful-mermaid");
    expect(text).toContain("beautiful boom");

    const code = el.querySelector(".abm-error pre code");
    expect(code).not.toBeNull();
    expect((code as HTMLElement).textContent).toBe(source);

    expect(el.querySelector(".abm-beautiful")).toBeNull();
  });
});

// --- renderError ---------------------------------------------------------------

describe("renderError", () => {
  it("stringifies non-Error values into the message", () => {
    const el = document.createElement("div");
    renderError(el, "beautiful-mermaid", "plain string failure", "graph TD");

    const message = el.querySelector(".abm-error-message");
    expect((message as HTMLElement).textContent).toBe("plain string failure");
  });
});

// --- appendSvg -----------------------------------------------------------------

describe("appendSvg", () => {
  it("parses and appends a valid <svg> as a real DOM node", () => {
    const host = document.createElement("div");
    appendSvg(host, '<svg id="parsed-output"><g>content</g></svg>');

    const svg = host.querySelector("svg");
    expect(svg).not.toBeNull();
    expect((svg as Element).getAttribute("id")).toBe("parsed-output");
    expect(host.childNodes.length).toBe(1);
  });

  it("binds the appended node to the host's owner document", () => {
    const host = document.createElement("div");
    appendSvg(host, "<svg>content</svg>");

    expect((host.firstChild as Element).ownerDocument).toBe(host.ownerDocument);
  });

  it("throws when the parsed root is not an <svg> element", () => {
    const host = document.createElement("div");
    expect(() => appendSvg(host, "this is not svg")).toThrow(/invalid SVG/i);
  });

  it("recovers diagrams with HTML-style <br> labels via the HTML-parser fallback", () => {
    // Mermaid 11 emits <br> (no XML self-close) and <p> inside foreignObject
    // for multi-line labels — illegal XML, exactly what Obsidian tolerates.
    const host = document.createElement("div");
    appendSvg(
      host,
      '<svg id="html-labels"><foreignObject><div><p>A<br>B</p></div></foreignObject></svg>',
    );

    const svg = host.querySelector("svg");
    expect(svg).not.toBeNull();
    expect((svg as Element).getAttribute("id")).toBe("html-labels");
    expect(svg!.querySelector("br")).not.toBeNull();
  });

  it("still throws when neither parse yields an <svg> element", () => {
    const host = document.createElement("div");
    expect(() => appendSvg(host, "<div>no diagram here</div>")).toThrow(/invalid SVG/i);
  });
});

// --- findMermaidFences ---------------------------------------------------------

describe("findMermaidFences", () => {
  it("locates a single mermaid fence and extracts its inner source", () => {
    const doc = "intro\n\n```mermaid\nflowchart TD\n  A --> B\n```\n\noutro";
    const fences = findMermaidFences(doc);

    expect(fences).toHaveLength(1);
    expect(fences[0].source).toBe("flowchart TD\n  A --> B");
    expect(doc.slice(fences[0].from, fences[0].from + 3)).toBe("```");
  });

  it("locates multiple fences in document order", () => {
    const doc = "```mermaid\ngraph TD\n```\ntext\n```mermaid\npie\n```";
    const fences = findMermaidFences(doc);

    expect(fences.map((f) => f.source)).toEqual(["graph TD", "pie"]);
  });

  it("ignores fences for other languages", () => {
    const doc = "```js\nconst a = 1;\n```\n\n```python\nx = 2\n```";
    expect(findMermaidFences(doc)).toHaveLength(0);
  });

  it("supports tilde fences and matching closing markers", () => {
    const doc = "~~~mermaid\nsequenceDiagram\n  A->>B: hi\n~~~";
    const fences = findMermaidFences(doc);

    expect(fences).toHaveLength(1);
    expect(fences[0].source).toBe("sequenceDiagram\n  A->>B: hi");
  });

  it("returns no fences for an unterminated block", () => {
    const doc = "```mermaid\nflowchart TD\n  A --> B";
    expect(findMermaidFences(doc)).toHaveLength(0);
  });
});

// --- Live Preview widget rendering (renderWidget) ------------------------------

describe("renderWidget", () => {
  it("mounts a toggleable container with a synchronous Beautiful render", () => {
    renderBeautifulSync.mockReturnValue('<svg id="lp-beautiful">x</svg>');
    const plugin = makePlugin();

    const host = plugin.renderWidget("flowchart TD\n  A --> B");

    expect(renderBeautifulSync).toHaveBeenCalledTimes(1);
    expect(host.querySelector(".abm-block")).not.toBeNull();
    const container = host.querySelector(".abm-beautiful");
    expect(container).not.toBeNull();
    expect((container as HTMLElement).querySelector("svg")).not.toBeNull();
    expect(host.querySelector(".abm-error")).toBeNull();
  });

  it("shows an error box when the synchronous beautiful render throws", () => {
    renderBeautifulSync.mockImplementation(() => {
      throw new Error("sync boom");
    });
    const plugin = makePlugin();

    const host = plugin.renderWidget("flowchart TD\n  A --> B");

    const errorBox = host.querySelector(".abm-error");
    expect(errorBox).not.toBeNull();
    expect((errorBox as HTMLElement).textContent).toContain("beautiful-mermaid");
    expect((errorBox as HTMLElement).textContent).toContain("sync boom");
  });

  it("renders the System view via loadMermaid (unsupported type in Live Preview)", async () => {
    __setMermaidRender(async () => ({ svg: '<svg id="lp-sys">x</svg>' }));
    const plugin = makePlugin();

    const host = plugin.renderWidget("timeline\n  title T");
    await flush();

    // Unsupported → default System → loaded once, SVG injected, no native node.
    expect(__loadMermaidCalls()).toBe(1);
    expect((host.querySelector(".abm-view-system") as HTMLElement).querySelector("svg#lp-sys")).not.toBeNull();
    expect(host.querySelector("code.language-mermaid")).toBeNull();
  });

  it("opens the native picker without passing the press to the editor", () => {
    const host = makePlugin().renderWidget("flowchart TD\n  A --> B");
    const editorMouseDown = vi.fn();
    host.addEventListener("mousedown", editorMouseDown);
    const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    host.querySelector("select")!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(editorMouseDown).not.toHaveBeenCalled();
  });

  it("switching mode on the widget container updates dataset without a rebuild", async () => {
    __setMermaidRender(async () => ({ svg: '<svg id="lp-sys2">x</svg>' }));
    renderBeautifulSync.mockReturnValue('<svg id="lp-b2">x</svg>');
    const plugin = makePlugin();
    const host = plugin.renderWidget("flowchart TD\n  A --> B");
    await flush();

    chooseMode(host, "system");
    await flush();

    const container = host.querySelector<HTMLElement>(".abm-block")!;
    expect(container.dataset.mode).toBe("system");
    expect(plugin.getMode("flowchart TD\n  A --> B")).toBe("system");
    // System slot populated after the change.
    expect((container.querySelector(".abm-view-system") as HTMLElement).querySelector("svg")).not.toBeNull();
  });
});

// --- pele render path ----------------------------------------------------------

describe("pele render path", () => {
  it("stays lazy under the default renderer", async () => {
    const plugin = makePlugin();
    const el = document.createElement("div");

    await route(plugin, "flowchart TD\n  A --> B", el);

    expect(renderPele).not.toHaveBeenCalled();
    expect(el.querySelector(".abm-pele")).toBeNull();
    expect(el.querySelector('option[value="pele"]')).not.toBeNull();
  });

  it("renders Pele eagerly in Reading View when it is the preferred renderer", async () => {
    const plugin = makePlugin();
    plugin.settings.preferredRenderer = "pele";
    const el = document.createElement("div");

    await route(plugin, "flowchart TD\n  A --> B", el);

    expect(renderPele).toHaveBeenCalledTimes(1);
    expect(el.querySelector(".abm-block")!.getAttribute("data-mode")).toBe("pele");
    expect(el.querySelector(".abm-pele svg")).not.toBeNull();
  });

  it("renders Pele for a type beautiful-mermaid cannot draw", async () => {
    const plugin = makePlugin();
    plugin.settings.preferredRenderer = "pele";
    const el = document.createElement("div");

    await route(plugin, "gantt\n  title G", el);
    await flush();

    expect(renderPele).toHaveBeenCalledTimes(1);
    expect(el.querySelector(".abm-pele svg")).not.toBeNull();
    // Pele owns this type, so the native engine is never loaded.
    expect(__loadMermaidCalls()).toBe(0);
  });

  it("shows an .abm-error box when pele rejects the source", async () => {
    renderPele.mockImplementation(() => {
      throw new Error("pele boom");
    });
    const plugin = makePlugin();
    plugin.settings.preferredRenderer = "pele";
    const el = document.createElement("div");
    const source = "flowchart TD\n  A --> B";

    await route(plugin, source, el);

    const errorBox = el.querySelector(".abm-error");
    expect(errorBox).not.toBeNull();
    const text = (errorBox as HTMLElement).textContent ?? "";
    expect(text).toContain("pele");
    expect(text).toContain("pele boom");
    expect((el.querySelector(".abm-error pre code") as HTMLElement).textContent).toBe(source);
  });

  it("renders Pele in Live Preview (synchronous widget) when preferred", () => {
    const plugin = makePlugin();
    plugin.settings.preferredRenderer = "pele";

    const host = plugin.renderWidget("flowchart TD\n  A --> B");

    expect(renderPele).toHaveBeenCalledTimes(1);
    expect(host.querySelector(".abm-pele svg")).not.toBeNull();
    expect(host.querySelector(".abm-error")).toBeNull();
  });

  it("switches to Pele lazily, once, when the option is selected", async () => {
    const plugin = makePlugin();
    const el = document.createElement("div");

    await route(plugin, "flowchart TD\n  A --> B", el);
    chooseMode(el, "pele");
    chooseMode(el, "pele");
    await flush();

    expect(renderPele).toHaveBeenCalledTimes(1);
    expect((el.querySelector(".abm-block") as HTMLElement).dataset.mode).toBe("pele");
    expect(plugin.getMode("flowchart TD\n  A --> B")).toBe("pele");
  });

  it("omits the Pele option for a type pele cannot draw", async () => {
    const plugin = makePlugin();
    const el = document.createElement("div");

    await route(plugin, "zenuml\n  A -> B", el);
    await flush();

    expect(el.querySelector('option[value="pele"]')).toBeNull();
    expect(offeredModes(el)).toEqual(["system", "source"]);
  });
});

// --- settings ------------------------------------------------------------------

describe("settings", () => {
  it("defaults to the Beautiful renderer", async () => {
    const plugin = makePlugin();
    // The mocked Plugin base has no persisted data.
    (plugin as unknown as { loadData: () => Promise<null> }).loadData = () =>
      Promise.resolve(null);
    await plugin.loadSettings();
    expect(plugin.settings.preferredRenderer).toBe("beautiful");
  });

  it("reads a stored renderer and ignores unknown values", async () => {
    const plugin = makePlugin();
    const load = (value: unknown) =>
      ((plugin as unknown as { loadData: () => Promise<unknown> }).loadData = () =>
        Promise.resolve(value));

    load({ preferredRenderer: "pele" });
    await plugin.loadSettings();
    expect(plugin.settings.preferredRenderer).toBe("pele");

    load({ preferredRenderer: "nonsense" });
    await plugin.loadSettings();
    expect(plugin.settings.preferredRenderer).toBe("beautiful");
  });

  it("persists the choice and drops per-block overrides so blocks re-adopt it", async () => {
    const plugin = makePlugin();
    const source = "flowchart TD\n  A --> B";
    const saveData = vi.fn().mockResolvedValue(undefined);
    (plugin as unknown as { saveData: unknown }).saveData = saveData;
    // refreshViews reaches app.workspace; supply an empty one.
    (plugin as unknown as { app: unknown }).app = {
      workspace: { getLeavesOfType: () => [], updateOptions: vi.fn() },
    };

    plugin.setMode(source, "system");
    plugin.settings.preferredRenderer = "pele";
    await plugin.saveSettings();

    expect(saveData).toHaveBeenCalledWith({ preferredRenderer: "pele" });
    // The remembered "system" override is gone, so the block follows the setting.
    expect(plugin.getMode(source)).toBe("pele");
  });
});

describe("Obsidian with host Pele", () => {
  const flow = "flowchart LR\n A --> B";

  async function start(preferredRenderer = "pele") {
    vi.spyOn(obsidian, "requireApiVersion").mockReturnValue(true);
    const host = {
      supports: (source: string) => source.startsWith("flowchart"),
      render: vi.fn((_source: string, _options: { linkSchemes: string[] }) => ({ svg: '<svg id="host-pele"></svg>' })),
    };
    vi.stubGlobal("pele", host);
    const plugin = new AutoBeautifulMermaidPlugin(
      { workspace: { containerEl: document.createElement("div") } } as never,
      {} as never,
    );
    Object.assign(plugin, {
      loadData: () => Promise.resolve({ preferredRenderer }),
      addSettingTab: vi.fn(),
    });
    const register = vi.spyOn(plugin, "registerView");
    await plugin.onload();
    return { plugin, host, view: () => register.mock.calls[0][1]({} as never) as DiagramView };
  }

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("maps the stored Pele preference to the host and preserves note links on both surfaces", async () => {
    const { plugin, host } = await start();
    const reading = document.createElement("div");
    await route(plugin, flow, reading);
    const live = plugin.renderWidget(flow);
    await flush();
    for (const el of [reading, live]) {
      expect(el.querySelector(".abm-view-system #host-pele")).not.toBeNull();
      expect(Array.from(el.querySelectorAll("option"), option => option.textContent)).toEqual([
        "Beautiful", "System (Pele)", "Mermaid.js", "Mermaid.js (ELK)", "All", "Source",
      ]);
    }
    expect(host.render.mock.calls[0][1].linkSchemes).toContain("obsidian");
    expect(plugin.settings.preferredRenderer).toBe("system");
    expect(Object.keys(plugin.rendererOptions)).toEqual(["beautiful", "system", "mermaid", "elk"]);
    expect(renderPele).not.toHaveBeenCalled();
  });

  it("keeps hand-drawn configuration in the source and gives Beautiful the diagram body", async () => {
    const { plugin } = await start("beautiful");
    const handDrawn = "---\nconfig:\n  look: handDrawn\n---\n" + flow;
    const el = document.createElement("div");
    await route(plugin, handDrawn, el);
    expect(renderBeautiful.mock.calls[0][0]).toBe(flow);
    expect(el.querySelector(".abm-source-code")?.textContent).toBe(handDrawn);
    plugin.renderWidget(handDrawn);
    expect(renderBeautifulSync.mock.calls[0][0]).toBe(flow);
  });

  it("offers a Mermaid.js-only declaration without a duplicate or an All option", async () => {
    const { plugin, host } = await start("beautiful");
    const source = '%% sample\nrailroad-ebnf-beta\nrule = "x";';
    const modes = allowedModes(source, host.supports);
    expect(modes).toEqual(["mermaid", "source"]);
    expect(plugin.getMode(source)).toBe("mermaid");
    expect(allowedModes("zenuml", host.supports)).toEqual(["system", "source"]);
  });

  it("only offers ELK for diagram types that use its layout", () => {
    const supported = ["graph LR;", "flowchart-elk LR", "classDiagram-v2", "stateDiagram", "erDiagram", "requirementDiagram"];
    for (const declaration of supported) {
      expect(allowedModes(declaration, () => false)).toContain("elk");
      expect(allowedModes(declaration)).not.toContain("elk");
    }
    for (const declaration of ["mindmap", "sequenceDiagram", "pie", "gantt"]) {
      expect(allowedModes(declaration, () => true)).not.toContain("elk");
    }
  });

  it("applies the ELK override only to its own render during a comparison", async () => {
    const { plugin } = await start("elk");
    const mermaid = (await import("mermaid")).default;
    const source = "---\nconfig:\n  layout: dagre\n  look: handDrawn\n---\n" + flow;
    expect(plugin.getMode(source)).toBe("elk");
    const el = document.createElement("div");
    await route(plugin, source, el);
    const calls = vi.mocked(mermaid.render);
    const elkSource = calls.mock.lastCall?.[1];
    expect(elkSource).toContain(source);
    expect(elkSource).toContain('"layout":"elk"');
    expect(el.querySelector(".abm-source-code")?.textContent).toBe(source);
    expect(el.querySelector(".abm-view-elk svg")).not.toBeNull();
    chooseMode(el, "all");
    await vi.waitFor(() => expect(el.querySelector(".abm-view-mermaid svg")).not.toBeNull());
    expect(calls.mock.lastCall?.[1]).toBe(source);
  });

  it("rebuilds saved Pele and All panes with the engines offered by the current host", async () => {
    const { view } = await start();
    const pane = view();
    await pane.setState({ source: flow, mode: "pele" }, { history: false });
    expect(pane.getState()).toEqual({ source: flow, mode: "system" });
    expect(pane.contentEl.querySelector(".abm-diagram-part-system #host-pele")).not.toBeNull();
    await pane.setState({ source: flow, mode: "all", renderers: ["beautiful", "pele", "system"] }, { history: false });
    expect(pane.getState()).toEqual({ source: flow, mode: "all", renderers: ["beautiful", "system", "mermaid", "elk"] });
    expect(pane.contentEl.querySelector(".abm-diagram-part-mermaid svg")).not.toBeNull();
    const elk = pane.contentEl.querySelector(".abm-diagram-part-elk");
    expect(elk?.querySelector(".abm-error-message")?.textContent).toBeUndefined();
    expect(elk?.querySelector("svg")).toBeTruthy();
    await pane.setState({ source: flow, mode: "elk" }, { history: false });
    expect(pane.getState()).toEqual({ source: flow, mode: "elk" });
    expect(pane.contentEl.querySelectorAll(".abm-diagram-part")).toHaveLength(1);
    expect(pane.contentEl.querySelector(".abm-diagram-part-elk svg")).not.toBeNull();
  });
});

// --- Open in new window ---------------------------------------------------------

describe("toolbar open button", () => {
  const SOURCE = "flowchart TD\n  A --> B";

  function mountWithOpen(initial: ViewMode = DEFAULT_MODE, modes: ViewMode[] = SUPPORTED_MODES) {
    const host = document.createElement("div");
    const openDiagram = vi.fn();
    const mode = modeHolder(initial);
    const { container } = mountMermaidBlock({
      host,
      source: SOURCE,
      modes,
      getMode: mode.getMode,
      setMode: mode.setMode,
      renderers: { beautiful: vi.fn(), system: vi.fn() },
      openDiagram,
    });
    const button = container.querySelector<HTMLButtonElement>(".abm-toolbar-open");
    return { container, openDiagram, button };
  }

  it("is absent when no openDiagram callback is given", () => {
    const host = document.createElement("div");
    mountMermaidBlock({
      host,
      source: SOURCE,
      modes: SUPPORTED_MODES,
      getMode: () => "beautiful",
      setMode: vi.fn(),
      renderers: { beautiful: vi.fn(), system: vi.fn() },
    });
    expect(host.querySelector(".abm-toolbar-open")).toBeNull();
  });

  it("sits after the mode picker with an icon and an accessible label", () => {
    const { container, button } = mountWithOpen();
    expect(button).not.toBeNull();
    expect(button!.getAttribute("aria-label")).toBe("Open in new window");
    expect(button!.dataset.icon).toBe("maximize-2");
    expect(button!.dataset.mode).toBeUndefined();
    const bar = container.querySelector(".abm-toolbar")!;
    expect(bar.lastElementChild).toBe(button);
  });

  it.each([
    ["beautiful", "beautiful"],
    ["all", "all"],
    ["system", "system"],
  ] as const)("in %s mode opens the %s view", (mode, expected) => {
    const { openDiagram, button } = mountWithOpen(mode);
    button!.click();
    expect(openDiagram).toHaveBeenCalledWith(expected);
  });

  it("follows mode switches made after mounting", () => {
    const { container, openDiagram, button } = mountWithOpen();
    chooseMode(container, "system");
    button!.click();
    expect(openDiagram).toHaveBeenCalledWith("system");
  });

  it("does nothing in Source mode", () => {
    const { openDiagram, button } = mountWithOpen("source");
    button!.click();
    expect(openDiagram).not.toHaveBeenCalled();
  });

  it("prevents mousedown default (cursor must not enter the fence)", () => {
    const { button } = mountWithOpen();
    const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    button!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it("is offered for unsupported types too (System render)", () => {
    const { openDiagram, button } = mountWithOpen("system", UNSUPPORTED_MODES);
    button!.click();
    expect(openDiagram).toHaveBeenCalledWith("system");
  });

  it("opens the Pele view in Pele mode", () => {
    const modes: ViewMode[] = ["beautiful", "pele", "system", "all", "source"];
    const { openDiagram, button } = mountWithOpen("pele", modes);
    button!.click();
    expect(openDiagram).toHaveBeenCalledWith("pele");
  });
});

describe("plugin.openDiagram", () => {
  const SOURCE = "flowchart TD\n  A --> B";
  const platform = obsidian.Platform as { isDesktopApp: boolean };

  function pluginWithWorkspace() {
    const leaf = { setViewState: vi.fn(() => Promise.resolve()) };
    const workspace = {
      openPopoutLeaf: vi.fn(() => leaf),
      getLeaf: vi.fn(() => leaf),
    };
    const plugin = new AutoBeautifulMermaidPlugin({ workspace } as never, {} as never);
    return { plugin, leaf, workspace };
  }

  afterEach(() => {
    platform.isDesktopApp = true;
  });

  it("on desktop opens a pop-out window holding the source and mode", async () => {
    const { plugin, leaf, workspace } = pluginWithWorkspace();
    await plugin.openDiagram(SOURCE, "system");

    expect(workspace.openPopoutLeaf).toHaveBeenCalledTimes(1);
    expect(workspace.getLeaf).not.toHaveBeenCalled();
    expect(leaf.setViewState).toHaveBeenCalledWith({
      type: DIAGRAM_VIEW_TYPE,
      active: true,
      state: { source: SOURCE, mode: "system" },
    });
  });

  it("opens All mode from the source so the viewer resolves the current host renderers", async () => {
    const { plugin, leaf } = pluginWithWorkspace();
    await plugin.openDiagram("gantt\n  title G", "all");

    expect(leaf.setViewState).toHaveBeenCalledWith({
      type: DIAGRAM_VIEW_TYPE,
      active: true,
      state: {
        source: "gantt\n  title G",
        mode: "all",
      },
    });
  });

  it("on mobile (no pop-out windows) opens a new tab instead", async () => {
    platform.isDesktopApp = false;
    const { plugin, workspace } = pluginWithWorkspace();
    await plugin.openDiagram(SOURCE, "beautiful");

    expect(workspace.openPopoutLeaf).not.toHaveBeenCalled();
    expect(workspace.getLeaf).toHaveBeenCalledWith("tab");
  });

  it("is wired to the Reading View and Live Preview toolbars", async () => {
    renderBeautiful.mockResolvedValue("<svg>x</svg>");
    renderBeautifulSync.mockReturnValue("<svg>x</svg>");
    const plugin = makePlugin();
    const open = vi.spyOn(plugin, "openDiagram").mockResolvedValue();

    const el = document.createElement("div");
    await route(plugin, SOURCE, el);
    el.querySelector<HTMLElement>(".abm-toolbar-open")!.click();
    expect(open).toHaveBeenLastCalledWith(SOURCE, "beautiful");

    const host = plugin.renderWidget("gantt\n  title G");
    host.querySelector<HTMLElement>(".abm-toolbar-open")!.click();
    expect(open).toHaveBeenLastCalledWith("gantt\n  title G", "system");
  });
});

describe("renderDiagramInto", () => {
  it("dispatches to the chosen engine", async () => {
    renderBeautiful.mockResolvedValue('<svg id="pop-b">x</svg>');
    renderPele.mockReturnValue({ svg: '<svg id="pop-p">x</svg>' });
    __setMermaidRender(async () => ({ svg: '<svg id="pop-s">x</svg>' }));
    const plugin = makePlugin();

    const a = document.createElement("div");
    await plugin.renderDiagramInto(a, "flowchart TD", "beautiful");
    expect(a.querySelector(".abm-beautiful svg#pop-b")).not.toBeNull();

    const b = document.createElement("div");
    await plugin.renderDiagramInto(b, "flowchart TD", "pele");
    expect(b.querySelector(".abm-pele svg#pop-p")).not.toBeNull();

    const c = document.createElement("div");
    await plugin.renderDiagramInto(c, "gantt", "system");
    expect(c.querySelector("svg#pop-s")).not.toBeNull();
  });
});
