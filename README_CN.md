# Auto Beautiful Mermaid

[English](README.md) | 中文

在 Obsidian 笔记里，用 Beautiful、Pele 和 Mermaid.js 渲染同一张图。点开图上的下拉框就能切换样式，也可以选 **All** 上下对照各个引擎的布局，笔记里只需保留一个 `mermaid` 代码块。

| Obsidian 版本 | 可选渲染器 |
| --- | --- |
| 1.15 及以上 | Beautiful、**System (Pele)**（Obsidian 内置）、**Mermaid.js**（插件自带，可离线使用，支持切换到 **ELK** 布局） |
| 1.4 至 1.14 | Beautiful、**Pele**（插件自带）、**System**（Obsidian 内置的 Mermaid） |

阅读视图和实时预览使用相同的工具栏。可以将单图或 All 对比视图弹出到独立窗口，使用滚轮或触控板缩放、拖动平移、双击适应窗口。移动端在新标签页打开。

## 工具栏模式

鼠标移到图上或按 Tab 聚焦后，工具栏会显示当前模式。点开下拉框即可切换渲染器、对比视图或源码。窄分栏里，下拉框显示在图的上方。

| 选项 | 显示内容 |
|------|---------|
| **Beautiful** | beautiful-mermaid 1.1.3，配色跟随 Obsidian 主题 |
| **System** | 当前 Obsidian 的引擎；1.15 起标为 **System (Pele)** |
| **Mermaid.js** | 1.15 起可选，使用插件离线内置的原版 Mermaid.js 11.17.2，支持手绘风格等原版布局选项 |
| **Mermaid.js (ELK)** | 为流程图、类图、状态图、ER 图和需求图重新排列节点和连线，保留图中的配色与手绘设置。选择 **All** 可以直接对照两种布局。 |
| **Pele** | 较旧的 Obsidian 使用插件自带的 Pele 1.13.0，可用 Mermaid 的调色板变量指定颜色，例如用 `pie1` 设置饼图第一块的颜色 |
| **All** | 当前类型有两种以上可用渲染方式时，将结果上下叠放 |
| **Source** | 原始代码 |

选择按代码块源码在会话内记忆。**Source** 始终可用，随时可以回到原文。

## 选择默认渲染器

**设置 → 第三方插件 → Auto Beautiful Mermaid → 默认渲染器。** 新建的块以所选渲染器开局，工具栏仍可逐块覆盖。修改设置会清空逐块选择并立即重绘已打开的视图。

怎么选：

- **Beautiful** 默认用于流程图、时序图、状态图、类图、ER 图和 XY 图表，文字与背景跟随 Obsidian 主题。
- **System** 使用当前宿主的渲染器。升级到 1.15 后，已有的 Pele 偏好自动对应 System (Pele)，图上的 `obsidian://` 笔记链接仍可用。
- **Mermaid.js** 使用 Mermaid 11 的经典布局。在图表开头的 YAML 配置中，把 `config.look` 设为 `handDrawn` 可绘制手绘风格的流程图。把 `config.theme` 设为 `base` 后，还可以用 `config.themeVariables.primaryColor` 指定节点颜色。
- **Pele** 在较旧的 Obsidian 上也能绘制甘特图、思维导图等类型。

所选引擎不支持该类型时，优先使用支持它的 System，再选其他可用引擎。

## 支持的图表类型

| 类型 | 关键词 | Beautiful | Pele |
|------|--------|:---------:|:----:|
| 流程图 | `flowchart` / `graph` | ✅ | ✅ |
| 时序图 | `sequenceDiagram` | ✅ | ✅ |
| 状态图 | `stateDiagram` / `stateDiagram-v2` | ✅ | ✅ |
| 类图 | `classDiagram` | ✅ | ✅ |
| ER 图 | `erDiagram` | ✅ | ✅ |
| XY 图表 | `xychart` / `xychart-beta` | ✅ | ✅ |
| 甘特图 | `gantt` | — | ✅ |
| 饼图 | `pie` | — | ✅ |
| 思维导图 | `mindmap` | — | ✅ |
| 时间线 | `timeline` | — | ✅ |
| 用户旅程 | `journey` | — | ✅ |
| Git 图 | `gitGraph` | — | ✅ |
| 四象限 | `quadrantChart` | — | ✅ |
| 桑基图 | `sankey-beta` | — | ✅ |
| 块图 | `block-beta` | — | ✅ |
| 架构图 | `architecture-beta` | — | ✅ |
| 看板 | `kanban` | — | ✅ |
| 雷达图 | `radar-beta` | — | ✅ |
| 矩形树图 | `treemap-beta` | — | ✅ |
| C4 | `C4Context` / `C4Container` / … | — | ✅ |
| 数据包 | `packet-beta` | — | ✅ |
| 需求图 | `requirementDiagram` | — | ✅ |

表中列出 Beautiful 与 Pele 的常见类型。System (Pele) 按宿主能力显示；原版 Mermaid.js 的类型范围取决于插件随附的版本。

## 安装

### 社区插件商店（推荐）

1. 打开 Obsidian 设置 → 第三方插件 → 浏览
2. 搜索 **Auto Beautiful Mermaid**
3. 点击安装，然后启用

### 手动安装

1. 从 [最新 Release](https://github.com/rxdxxxx/obsidian-auto-beautiful-mermaid/releases/latest) 下载 `main.js`、`manifest.json`、`styles.css`
2. 复制到 `<vault>/.obsidian/plugins/auto-beautiful-mermaid/`
3. 重新加载 Obsidian，在设置 → 第三方插件中启用

## 兼容性

- 最低 Obsidian 版本：**1.4.0**
- 与 `beautiful-mermaid-renderer` 插件冲突 —— 两者都装时请禁用其一
- Pele 链接：放行了 `click A "obsidian://..."`，节点链接可以打开 vault 内笔记；`javascript:` 等不安全 scheme 由 pele 自身过滤

## 开发

```bash
npm install
npm run dev      # 监听模式
npm run build    # 生产构建
npm run test     # 单元测试
npm run lint     # obsidianmd eslint 规范
```

详细架构说明和双重渲染问题根因分析见 [DEVELOPMENT.md](DEVELOPMENT.md)。

## 许可证

[MIT](LICENSE)
