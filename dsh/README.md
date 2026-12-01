# 即时设计桥（DSH 插件）

DSH Host 插件：在 `127.0.0.1:38460` 提供 WebSocket 桥接，接收 [即时设计](https://js.design) 插件面板推送的选区上下文，并暴露三个工具：

- `jsdesign_status`：连接状态、当前文件/页面/选区概览
- `jsdesign_selection`：导出选区快照（固定格式 `jsdesign-snapshot/1`，Markdown + JSON 落盘）
- `jsdesign_list_frames`：列出当前页顶层画板

安装与使用见 [docs/DETAIL.md](docs/DETAIL.md)；即时设计端插件在仓库 `plugin/` 目录，菜单 **插件 → 开发者 → 导入插件** 选择 `plugin/manifest.json`。

端口默认 38460，可用环境变量 `JSDESIGN_BRIDGE_PORT` 覆盖（面板里需填同一端口）。
