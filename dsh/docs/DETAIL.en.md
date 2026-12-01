# JsDesign bridge

Export the layers selected in [js.design](https://js.design) as a fixed `jsdesign-snapshot/1` payload so DSH can generate or modify pages from the design as context.

## What it does

- A js.design plugin panel (`plugin/`) connects to the local DSH bridge over WebSocket.
- Three DSH tools:
  - `jsdesign_status` — bridge and panel status, current file / page / selection overview;
  - `jsdesign_selection` — export the current selection (readable Markdown layer tree plus a full JSON file on disk);
  - `jsdesign_list_frames` — list top-level frames of the current page with ids.
- The snapshot records hierarchy, position relative to the parent and absolute page coordinates, size, rotation, opacity, auto layout, fills/background colors (HEX and rgba), strokes, corner radii, shadows, constraints, text (content, size, family, color, line height, alignment), component instance origin, and global tokens.

## Install

1. Open a file on js.design in Chrome, choose **Plugins → Developer → Import plugin**, and pick `plugin/manifest.json`; run **Plugins → JsDesign bridge** and keep the panel open (default `ws://127.0.0.1:38460`).
2. Install this bundle in DSH; the bridge listens on `127.0.0.1:38460` while DSH runs. Override the port with `JSDESIGN_BRIDGE_PORT` and set the same port in the panel.

## Usage

Select one or more frames/layers on the canvas, then call `jsdesign_selection` (optionally with `nodeId` and `maxDepth`). The Markdown tree is returned inline and the complete JSON is saved to a temp file whose path is included.

## Limitations

- Read-only: the bridge never writes back to the canvas.
- The panel must stay open; closing it makes the tools report "panel not connected".
- A second panel tab replaces the previous connection.

See `docs/DETAIL.md` (Simplified Chinese) for the full format reference and troubleshooting table.
