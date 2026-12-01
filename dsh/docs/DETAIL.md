# 即时设计桥

把 [即时设计](https://js.design)（js.design，网页版与桌面端均可）画布中**当前选中的画板/图层**导出为固定格式 `jsdesign-snapshot/1` 快照，让 DSH 以设计稿为上下文生成或修改页面代码。

## 它做什么

- 在即时设计里安装一个小插件（`plugin/` 目录）：面板通过 WebSocket 连接 DSH 本地桥接服务。
- DSH 侧提供三个工具：
  - `jsdesign_status`：桥接服务与面板连接状态、当前文件 / 页面 / 选区概览；
  - `jsdesign_selection`：导出选区快照（Markdown 图层树 + 完整 JSON 落盘），是"生成/修改页面"的主要上下文来源；
  - `jsdesign_list_frames`：列出当前页面的顶层画板及 id，选区为空或想按名字定位画板时使用。
- 快照固定包含：层级结构、每个元素相对父级与页面绝对位置、尺寸、旋转、不透明度、自动布局（方向/内边距/间距/对齐）、填充与背景色（HEX + rgba）、描边、圆角、阴影、约束、文本（内容、字号、字体、字色、行高、对齐）、组件实例来源，以及全局 tokens（色彩/字号/字体/圆角/间距）。

## 安装

### 1. 即时设计插件

1. Chrome 打开 https://js.design 并打开目标文件；
2. 顶部菜单 **插件 → 开发者 → 导入插件**，选择本仓库 `plugin/manifest.json`；
3. 运行 **插件 → 即时设计桥**，面板默认连接 `ws://127.0.0.1:38460`，显示「已连接 DSH」即成功（端口可在面板里改，改完自动重连）。

### 2. DSH 插件

安装本 bundle 后（Plugins 面板里显示「即时设计桥」），桥接服务随 DSH 启动，监听 `127.0.0.1:38460`。

端口冲突时用环境变量覆盖：`JSDESIGN_BRIDGE_PORT=38461`，并在即时设计面板里填同一个端口。

## 使用

1. 在画布中选中一个或多个画板/图层；
2. 让 DSH 调用 `jsdesign_selection`，或直接说"按我选中的设计稿生成页面"；
3. DSH 会拿到 Markdown 图层树（可直接阅读）与完整 JSON 路径（精确坐标、样式可再读取）。

`jsdesign_selection` 参数：

| 参数 | 说明 |
| --- | --- |
| `nodeId` | 可选，只导出指定画板/图层（用 `jsdesign_list_frames` 查 id） |
| `maxDepth` | 可选，最大嵌套层级，默认 40 |

## 快照格式（jsdesign-snapshot/1）

```jsonc
{
  "format": "jsdesign-snapshot/1",
  "document": { "id": "…", "name": "星物联小程序" },
  "page": { "id": "…", "name": "首页" },
  "stats": { "nodes": 42, "textNodes": 8, "instanceNodes": 2, "images": 1, "hidden": 0 },
  "tokens": { "colors": ["#FFFFFF"], "fontSizes": [14, 16], "fontFamilies": ["PingFang SC/Semibold"], "radii": [8], "spacings": [8, 16] },
  "roots": [
    {
      "id": "…", "name": "首页", "type": "FRAME", "visible": true, "zIndex": 0,
      "rect": { "x": 0, "y": 0, "width": 430, "height": 932 },   // 相对父级
      "absRect": { "x": 0, "y": 0, "width": 430, "height": 932 }, // 页面绝对坐标
      "layout": { "mode": "VERTICAL", "itemSpacing": 8, "padding": { "top": 12, "right": 16, "bottom": 12, "left": 16 }, "primaryAxisAlignItems": "MIN", "counterAxisAlignItems": "CENTER" },
      "fills": [{ "type": "SOLID", "color": "#FFFFFF", "rgba": "rgba(255, 255, 255, 1)" }],
      "cornerRadius": 8,
      "effects": [{ "type": "DROP_SHADOW", "radius": 4, "offset": { "x": 0, "y": 2 }, "rgba": "rgba(0, 0, 0, 0.2)" }],
      "children": [
        { "type": "TEXT", "text": { "characters": "立即登录", "fontSize": 16, "fontName": { "family": "PingFang SC", "style": "Semibold" }, "lineHeight": { "unit": "PIXELS", "value": 24 } }, "fills": [{ "type": "SOLID", "color": "#1F2329" }] }
      ]
    }
  ]
}
```

- 隐藏图层默认跳过（计入 `stats.hidden`）；`maxDepth` 截断时节点带 `childrenTruncated`，子节点数保留在 `childCount`。
- 文本超过 2000 字会截断并标记 `charactersTruncated`。
- 颜色统一输出大写 HEX（不带 alpha）与 `rgba(…)` 两个字段；渐变输出 `gradientStops`。

## 限制

- **只读**：目前只从画布读取，不会写回即时设计（不生成新图层、不改样式）。
- 一次导出的是"当前选区"；选区为空时工具报错并提示先用 `jsdesign_list_frames`。
- 依赖面板保持打开：面板关闭后 DSH 侧工具会提示未连接。
- 每个「即时设计」面板标签页只维护一条连接，重复打开会替换旧连接。

## 排错

| 现象 | 处理 |
| --- | --- |
| 面板一直显示「DSH 未连接」 | 确认 DSH 已安装并启用本插件；确认端口一致（默认 38460）；检查本机防火墙是否拦截 127.0.0.1 |
| 工具提示「面板未连接」 | 在即时设计里打开 **插件 → 即时设计桥**，并保持面板打开 |
| 工具提示「没有选中图层」 | 在画布中选中画板/图层，或改用 `jsdesign_selection { nodeId }` |
| 导出内容不全 | 提高 `maxDepth`，或对具体画板单独导出 |
