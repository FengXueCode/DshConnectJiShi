import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { renderSnapshotMarkdown } from '../format.js'

const here = dirname(fileURLToPath(import.meta.url))
const codePath = join(here, '..', '..', 'plugin', 'code.js')

const RED = { r: 1, g: 0, b: 0, a: 1 }
const DARK = { r: 0.12, g: 0.12, b: 0.12, a: 1 }

function makeNode(partial) {
  return Object.assign(
    {
      fills: [],
      strokes: [],
      effects: [],
      visible: true,
      children: [],
    },
    partial,
  )
}

async function createHarness() {
  const textNode = makeNode({
    id: 'n-text',
    name: '立即登录',
    type: 'TEXT',
    x: 24,
    y: 100,
    width: 200,
    height: 48,
    characters: '立即登录',
    fontName: { family: 'PingFang SC', style: 'Semibold' },
    fontSize: 16,
    lineHeight: { unit: 'PIXELS', value: 24 },
    textAlignHorizontal: 'CENTER',
    fills: [{ type: 'SOLID', color: DARK }],
  })
  const icon = makeNode({
    id: 'n-icon',
    name: '图标',
    type: 'RECTANGLE',
    x: 8,
    y: 8,
    width: 24,
    height: 24,
    fills: [{ type: 'SOLID', color: RED }],
  })
  const iconWrap = makeNode({
    id: 'n-icon-wrap',
    name: '图标容器',
    type: 'GROUP',
    x: 24,
    y: 248,
    width: 24,
    height: 24,
    children: [icon],
  })
  const button = makeNode({
    id: 'n-button',
    name: '主按钮',
    type: 'RECTANGLE',
    x: 24,
    y: 200,
    width: 100,
    height: 40,
    cornerRadius: 8,
    layoutPositioning: 'ABSOLUTE',
    children: [iconWrap],
    fills: [
      { type: 'SOLID', color: RED },
      {
        type: 'GRADIENT_LINEAR',
        gradientStops: [
          { position: 0, color: RED },
          { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
        ],
      },
    ],
    effects: [{ type: 'DROP_SHADOW', radius: 4, offset: { x: 0, y: 2 }, color: { r: 0, g: 0, b: 0, a: 0.2 } }],
  })
  const frame = makeNode({
    id: 'n-frame',
    name: '首页',
    type: 'FRAME',
    x: 0,
    y: 56,
    width: 430,
    height: 932,
    layoutMode: 'VERTICAL',
    itemSpacing: 8,
    paddingTop: 12,
    paddingRight: 16,
    paddingBottom: 12,
    paddingLeft: 16,
    primaryAxisAlignItems: 'MIN',
    counterAxisAlignItems: 'CENTER',
    clipsContent: true,
    fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 1 } }],
    children: [textNode, button],
  })
  const page = {
    id: 'p-home',
    name: '首页',
    selection: [frame],
    children: [frame],
  }
  const byId = new Map([
    ['p-home', page],
    ['n-frame', frame],
    ['n-text', textNode],
    ['n-button', button],
    ['n-icon-wrap', iconWrap],
    ['n-icon', icon],
  ])

  const messages = []
  const ui = {
    postMessage(message) {
      messages.push(message)
    },
    onmessage: null,
  }
  const jsDesign = {
    mixed: Symbol('mixed'),
    root: { id: 'doc-1', name: '星物联小程序' },
    currentPage: page,
    ui,
    showUI() {},
    on() {},
    getNodeById(id) {
      return byId.get(id) || null
    },
  }

  const source = await readFile(codePath, 'utf8')
  new Function('jsDesign', '__html__', source)(jsDesign, '<html></html>')

  const rpc = (method, params = {}) => {
    const before = messages.length
    try {
      ui.onmessage({ type: 'rpc', id: `t-${before}`, method, params })
    } catch (err) {
      return Promise.reject(err)
    }
    return new Promise((resolve, reject) => {
      const started = Date.now()
      const tick = () => {
        const found = messages.slice(before).find((message) => message.type === 'rpc-result')
        if (found) return resolve(found)
        if (Date.now() - started > 2000) return reject(new Error(`rpc timeout: ${method}`))
        setTimeout(tick, 0)
      }
      tick()
    })
  }

  return { jsDesign, page, frame, textNode, button, messages, ui, rpc }
}

test('选中画板时导出固定格式快照', async () => {
  const harness = await createHarness()
  const result = await harness.rpc('get_selection_snapshot', {})
  assert.equal(result.ok, true, result.error)
  const snapshot = result.result
  assert.equal(snapshot.format, 'jsdesign-snapshot/1')
  assert.equal(snapshot.document.name, '星物联小程序')
  assert.equal(snapshot.page.name, '首页')
  assert.equal(snapshot.roots.length, 1)

  const root = snapshot.roots[0]
  assert.equal(root.type, 'FRAME')
  assert.deepEqual(root.rect, { x: 0, y: 56, width: 430, height: 932 })
  assert.deepEqual(root.absRect, { x: 0, y: 56, width: 430, height: 932 })
  assert.equal(root.layout.mode, 'VERTICAL')
  assert.equal(root.layout.itemSpacing, 8)
  assert.deepEqual(root.layout.padding, { top: 12, right: 16, bottom: 12, left: 16 })
  assert.equal(root.fills[0].color, '#FFFFFF')

  const [text, button] = root.children
  assert.equal(root.childCount, 2)
  assert.equal(text.type, 'TEXT')
  assert.deepEqual(text.absRect, { x: 24, y: 156, width: 200, height: 48 })
  assert.equal(text.text.fontSize, 16)
  assert.deepEqual(text.text.fontName, { family: 'PingFang SC', style: 'Semibold' })
  assert.equal(text.text.lineHeight.value, 24)
  assert.equal(text.fills[0].color, '#1F1F1F')
  assert.equal(button.cornerRadius, 8)
  assert.equal(button.fills[0].color, '#FF0000')
  assert.equal(button.fills[1].type, 'GRADIENT_LINEAR')
  assert.equal(button.fills[1].gradientStops[1].color, '#0000FF')
  assert.equal(button.effects[0].type, 'DROP_SHADOW')
  assert.equal(button.effects[0].radius, 4)

  assert.ok(snapshot.tokens.colors.includes('#FF0000'))
  assert.ok(snapshot.tokens.colors.includes('#FFFFFF'))
  assert.deepEqual(snapshot.tokens.fontSizes, [16])
  assert.deepEqual(snapshot.tokens.fontFamilies, ['PingFang SC/Semibold'])
  assert.ok(snapshot.tokens.radii.includes(8))
  assert.ok(snapshot.tokens.spacings.includes(8))
  assert.ok(snapshot.tokens.spacings.includes(16))
  assert.equal(snapshot.stats.textNodes, 1)

  const markdown = renderSnapshotMarkdown(snapshot)
  assert.match(markdown, /即时设计 · 文件「星物联小程序」\/ 页面「首页」/)
  assert.match(markdown, /\[FRAME\] 首页/)
  assert.match(markdown, /\[TEXT\] 立即登录/)
  assert.match(markdown, /16px/)
  assert.match(markdown, /#FF0000/)
})

test('支持指定 nodeId 导出单个节点', async () => {
  const harness = await createHarness()
  const result = await harness.rpc('get_selection_snapshot', { nodeId: 'n-button' })
  assert.equal(result.ok, true, result.error)
  assert.equal(result.result.source, 'node')
  assert.equal(result.result.roots.length, 1)
  assert.equal(result.result.roots[0].id, 'n-button')
})

test('maxDepth 截断更深的层级', async () => {
  const harness = await createHarness()
  const result = await harness.rpc('get_selection_snapshot', { maxDepth: 1 })
  assert.equal(result.ok, true, result.error)
  const root = result.result.roots[0]
  assert.equal(root.children.length, 2)
  assert.equal(root.childrenTruncated, undefined)
  const button = root.children[1]
  assert.equal(button.childrenTruncated, true)
  assert.equal(button.childCount, 1)
  assert.equal(result.result.stats.depthLimited, 1)
})

test('没有选中图层时返回明确错误', async () => {
  const harness = await createHarness()
  harness.page.selection = []
  const result = await harness.rpc('get_selection_snapshot', {})
  assert.equal(result.ok, false)
  assert.match(result.error, /没有选中图层/)
})

test('list_top_frames 返回页面顶层图层与选中标记', async () => {
  const harness = await createHarness()
  const result = await harness.rpc('list_top_frames', {})
  assert.equal(result.ok, true, result.error)
  assert.equal(result.result.frames.length, 1)
  const frame = result.result.frames[0]
  assert.equal(frame.id, 'n-frame')
  assert.equal(frame.selected, true)
  assert.equal(frame.width, 430)
})
