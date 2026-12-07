---
name: obsidian-115-pele-migration
description: >
  Obsidian 1.15 把内置 Mermaid 引擎从 mermaid.js 换成了 Pele,本插件的
  Pele/System 两个模式在旧插件里会重叠。用户提到 Obsidian 1.15、内置 Pele、
  System 和 Pele 渲染结果一样、升级后按钮重复、pele 内置适配时使用本 skill。
  Use when adapting this plugin for Obsidian 1.15+, where Pele replaces the
  bundled Mermaid engine and the Pele/System modes diverge or collapse.
metadata:
  author: auto-beautiful-mermaid
  version: "1.0"
---

## 1.15 适配

1.15 起，`loadMermaid()` 初始化宿主的 Pele。System (Pele) 通过宿主的 `render` 和 `supports` 工作，传入插件的链接配置以保留 `obsidian://` 笔记链接。Mermaid.js 11.x 是另一个随插件分发的离线引擎。较旧宿主继续使用 Beautiful、插件自带的 Pele 和原生 System。

新版本将已保存的 Pele 偏好和弹窗映射到 System。恢复 All 弹窗时按当前宿主和图表类型重新选择渲染器。

## 回归检查

- 在 1.15+ 的阅读视图和实时预览中打开普通流程图，切到 All，确认 Beautiful、System (Pele)、Mermaid.js、Mermaid.js (ELK) 各出现一次。弹窗应显示相同组合。
- 检查 `click A "obsidian://..."` 的宿主 Pele 输出保留链接，`look: handDrawn` 的 Mermaid.js 输出具有手绘样式。
- 在旧版宿主确认默认设置、工具栏和弹窗沿用 Beautiful、Pele、System。
- 更新 Mermaid.js 依赖时对照其内置图类型检查工具栏声明列表。独立注册的外部图类型不随原版包提供。

[Obsidian 1.15 正式版变更记录](https://obsidian.md/changelog/2026-11-02-desktop-v1.15.0/)
