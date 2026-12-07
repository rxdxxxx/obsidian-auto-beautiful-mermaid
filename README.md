# Auto Beautiful Mermaid

English | [中文](README_CN.md)

See how the same Mermaid diagram looks in Beautiful, Pele, and Mermaid.js, right inside your Obsidian note. Use the dropdown on a diagram to switch renderers, or choose **All** to compare their layouts in a vertical stack. Your note keeps a single `mermaid` block.

| Obsidian version | Available renderers |
| --- | --- |
| 1.15 and later | Beautiful, **System (Pele)** from Obsidian, and the plugin’s offline **Mermaid.js** with an optional **ELK** layout |
| 1.4 to 1.14 | Beautiful, the plugin’s **Pele**, and **System** for Obsidian’s built-in Mermaid |

Reading View and Live Preview share the same toolbar. Open a diagram or a stacked comparison in a pop-out window to pan, zoom, or double-click to fit. On mobile, the viewer opens in a new tab.

## Toolbar modes

Hover over a diagram or tab to its view picker. Open the dropdown to choose a renderer or view. In narrow panes the picker sits above the diagram.

| Option | Shows |
|--------|-------|
| **Beautiful** | beautiful-mermaid 1.1.3 with colors from your Obsidian theme |
| **System** | The current host renderer, labeled **System (Pele)** on Obsidian 1.15+ |
| **Mermaid.js** | Original Mermaid.js 11.17.2, bundled offline for Obsidian 1.15+, including hand-drawn flowcharts |
| **Mermaid.js (ELK)** | Repositions nodes and routes edges in flowcharts, class, state, ER, and requirement diagrams. Keeps the diagram’s colors and look. Choose **All** to compare the layouts. |
| **Pele** | Bundled Pele 1.13.0 on older hosts, including Mermaid palette variables such as `pie1` for pie slices |
| **All** | Stacked output when at least two rendering options support this type |
| **Source** | The raw fence |

Your choice is remembered for the session, keyed by the fence source. **Source** is always available, so you can always get back to the text.

## Choosing a default renderer

**Settings → Community Plugins → Auto Beautiful Mermaid → Default renderer.** New blocks start in the chosen renderer; the toolbar still overrides it per block. Changing the setting clears per-block choices and re-renders open views immediately.

A short guide:

- **Beautiful** is the default for flowcharts, sequence, state, class, ER, and XY charts. Its labels and backgrounds follow your Obsidian theme.
- **System** follows Obsidian. On upgrade to 1.15, an existing Pele preference selects System (Pele) and `obsidian://` note links remain available.
- **Mermaid.js** uses the classic Mermaid 11 layout. To draw a flowchart by hand, set `look: handDrawn` under `config` in the diagram’s YAML frontmatter. Set `theme: base` and `themeVariables.primaryColor` there to choose a node color.
- **Pele** offers Gantt charts, mind maps, and other diagram types on older hosts.

When the preferred renderer does not support a type, the plugin chooses System if available, then another supported renderer.

## Supported diagram types

| Type | Keyword | Beautiful | Pele |
|------|---------|:---------:|:----:|
| Flowchart | `flowchart` / `graph` | ✅ | ✅ |
| Sequence | `sequenceDiagram` | ✅ | ✅ |
| State | `stateDiagram` / `stateDiagram-v2` | ✅ | ✅ |
| Class | `classDiagram` | ✅ | ✅ |
| ER | `erDiagram` | ✅ | ✅ |
| XY chart | `xychart` / `xychart-beta` | ✅ | ✅ |
| Gantt | `gantt` | — | ✅ |
| Pie | `pie` | — | ✅ |
| Mindmap | `mindmap` | — | ✅ |
| Timeline | `timeline` | — | ✅ |
| User journey | `journey` | — | ✅ |
| Git graph | `gitGraph` | — | ✅ |
| Quadrant | `quadrantChart` | — | ✅ |
| Sankey | `sankey-beta` | — | ✅ |
| Block | `block-beta` | — | ✅ |
| Architecture | `architecture-beta` | — | ✅ |
| Kanban | `kanban` | — | ✅ |
| Radar | `radar-beta` | — | ✅ |
| Treemap | `treemap-beta` | — | ✅ |
| C4 | `C4Context` / `C4Container` / … | — | ✅ |
| Packet | `packet-beta` | — | ✅ |
| Requirement | `requirementDiagram` | — | ✅ |

The table lists common Beautiful and Pele types. System (Pele) follows the installed host's capabilities. Mermaid.js supports the declarations shipped with its bundled version.

## Installation

### Community Plugin Store (recommended)

1. Open Obsidian Settings → Community Plugins → Browse
2. Search for **Auto Beautiful Mermaid**
3. Click Install, then Enable

### Manual

1. Download `main.js`, `manifest.json`, `styles.css` from the [latest release](https://github.com/rxdxxxx/obsidian-auto-beautiful-mermaid/releases/latest)
2. Copy them to `<vault>/.obsidian/plugins/auto-beautiful-mermaid/`
3. Reload Obsidian and enable the plugin in Settings → Community Plugins

## Compatibility

- Minimum Obsidian version: **1.4.0**
- Conflicts with `beautiful-mermaid-renderer` — disable that plugin if both are installed
- Pele links: `click A "obsidian://..."` is allowed, so node links can open vault notes. `javascript:` and other unsafe schemes are dropped by pele itself

## Development

```bash
npm install
npm run dev      # watch mode
npm run build    # production build
npm run test     # unit tests
npm run lint     # obsidianmd eslint rules
```

See [DEVELOPMENT.md](DEVELOPMENT.md) for architecture details and the double-render root cause analysis.

## License

[MIT](LICENSE)
