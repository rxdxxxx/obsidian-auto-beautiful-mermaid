# Auto Beautiful Mermaid

[English](README.md) | 中文

一款 [Obsidian](https://obsidian.md) 插件：接管所有 `mermaid` 代码块，让你逐块或按 vault 统一选择用哪个引擎渲染。

| Obsidian 版本 | 可选渲染器 |
| --- | --- |
| 1.15 及以上 | Beautiful、System (Pele)、Mermaid.js |
| 1.14 及更早版本 | Beautiful、Pele、System（宿主内置的 Mermaid） |

阅读视图和实时预览使用相同的工具栏。可以将单图或 All 对比视图弹出到独立窗口，使用滚轮或触控板缩放、拖动平移、双击适应窗口。移动端在新标签页打开。

## 工具栏模式

鼠标移到图上或按 Tab 聚焦后，工具栏会显示当前模式。点开下拉框即可切换渲染器、对比视图或源码。窄分栏里，下拉框显示在图的上方。

| 选项 | 显示内容 |
|------|---------|
| **Beautiful** | beautiful-mermaid 的输出 |
| **System** | 当前 Obsidian 的引擎；1.15 起标为 **System (Pele)** |
| **Mermaid.js** | 1.15 起可选，使用插件离线内置的原版 Mermaid.js 11.17.2，支持手绘风格等原版布局选项 |
| **Pele** | 在 1.15 之前的宿主上使用插件自带的 Pele 1.12 |
| **All** | 至少两个引擎支持当前类型时显示，将可用结果上下叠放 |
| **Source** | 原始代码 |

选择按代码块源码在会话内记忆。**Source** 始终可用，随时可以回到原文。

## 选择默认渲染器

**设置 → 第三方插件 → Auto Beautiful Mermaid → 默认渲染器。** 新建的块以所选渲染器开局，工具栏仍可逐块覆盖。修改设置会清空逐块选择并立即重绘已打开的视图。

怎么选：

- **Beautiful**（默认）—— 流程图、时序图、状态图、类图、ER 图、XY 图表最好看。如果你大部分图属于这几类，选它。
- **System** 使用当前宿主的渲染器。升级到 1.15 后，已有的 Pele 偏好自动对应 System (Pele)，图上的 `obsidian://` 笔记链接仍可用。
- **Mermaid.js** 使用原版布局，例如带有 `look: handDrawn` 的流程图。首次选择此渲染器或包含它的 All 时，插件在本地初始化引擎。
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
