# 即时设计桥（jsdesign-bridge）

把 [即时设计](https://js.design) 画布中**选中的画板/图层**导出成固定格式 `jsdesign-snapshot/1`，供 DSH 以设计稿为上下文生成或修改页面。

```
浏览器（js.design）                          本机
┌───────────────────────────┐   WebSocket   ┌──────────────────────────┐
│ 即时设计插件面板 plugin/    │ ────────────▶ │ DSH Host 插件 dsh/        │
│  （ui.html + code.js）      │ 127.0.0.1:38460│  Bridge + 三个工具        │
└───────────────────────────┘               └──────────────────────────┘
```

## 目录

```
plugin/                即时设计插件（导入 js.design 即用，无需构建）
  manifest.json
  code.js              画布沙箱：读取选中节点 → jsdesign-snapshot/1
  ui.html              面板：内联脚本（WebSocket 客户端 + 选区展示）
dsh/                   DSH Host 插件（bundle）
  index.js             WebSocket 桥接服务 + 三个工具
  format.js            快照 → Markdown 渲染
  cordis.patch.yml     插件注册
  locale/ icon.svg docs/
  test/                node:test 单测与集成测试
```

## 快速开始

### 1. 导入即时设计插件

1. Chrome 打开 https://js.design 并打开目标文件；
2. 顶部菜单 **插件 → 开发者 → 导入插件**，选择 `plugin/manifest.json`；
3. 运行 **插件 → 即时设计桥**，面板显示「已连接 DSH」即可（默认端口 38460，可在面板中修改）。

### 2. 安装 DSH 插件

让 DSH 安装 `dsh/` 目录为本地 bundle（Plugins → 也支持「添加插件」选本地目录）。安装后桥接服务随 DSH 启动。

### 3. 获取设计上下文

在画布中选中画板/图层，然后让 DSH 调用：

- `jsdesign_status` —— 确认桥已连接（含接入步骤提示）
- `jsdesign_selection` —— 导出选区：内联 Markdown 图层树 + 完整 JSON 落盘路径；支持 `nodeId` / `maxDepth`
- `jsdesign_list_frames` —— 列出当前页顶层画板与 id

## 快照格式要点

`jsdesign-snapshot/1`，节点包含：`rect`（相对父级）/ `absRect`（页面绝对）、`zIndex` 层级顺序、`layout`（自动布局方向/内边距/间距/对齐）、`fills`（HEX + rgba）、`strokes`、`cornerRadius` / `cornerRadii`、`effects`（阴影/模糊）、`constraints`、`text`（内容/字号/字体/字色/行高/对齐）、`isInstance` + `mainComponent`；顶层还有 `tokens` 汇总（色彩/字号/字体/圆角/间距）。完整字段见 [dsh/docs/DETAIL.md](dsh/docs/DETAIL.md)。

## 开发

```powershell
cd dsh
npm install          # 安装 ws
node --test          # 17 个用例：桥接 RPC、选区序列化、工具注册与输出
```

端口覆盖：`JSDESIGN_BRIDGE_PORT=38461`（DSH 侧），同时在即时设计面板里填同一端口。

## 已知限制

- 只读：不写回画布（不创建图层、不改样式）。
- 面板需保持打开；关闭后工具会提示未连接。
- 同一时间只保留一个面板连接，重复打开会替换旧连接。
