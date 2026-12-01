import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { apply } from '../index.js'

function createCtx() {
  const tools = []
  const ctx = {
    tools: {
      register(tool) {
        tools.push(tool)
      },
    },
    disposers: [],
    effect(fn) {
      this.disposers.push(fn())
    },
    logger: { info() {}, warn() {} },
  }
  return { ctx, tools }
}

async function waitFor(check, timeoutMs = 3000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('waitFor timeout')
}

const SNAPSHOT = {
  format: 'jsdesign-snapshot/1',
  generatedAt: '2026-12-01T00:00:00.000Z',
  document: { id: 'doc-1', name: '星物联小程序' },
  page: { id: 'p-home', name: '首页' },
  source: 'selection',
  options: { maxDepth: 40 },
  stats: { nodes: 2, textNodes: 1, instanceNodes: 0, images: 0, hidden: 0, depthLimited: 0 },
  tokens: { colors: ['#FFFFFF', '#1F2329'], fontSizes: [16], fontFamilies: ['PingFang SC/Semibold'], radii: [], spacings: [] },
  roots: [
    {
      id: 'n-frame',
      name: '首页',
      type: 'FRAME',
      visible: true,
      zIndex: 0,
      rect: { x: 0, y: 0, width: 430, height: 932 },
      absRect: { x: 0, y: 0, width: 430, height: 932 },
      fills: [{ type: 'SOLID', color: '#FFFFFF', rgba: 'rgba(255, 255, 255, 1)' }],
      layout: { mode: 'VERTICAL', itemSpacing: 8, padding: { top: 12, right: 16, bottom: 12, left: 16 } },
      childCount: 1,
      children: [
        {
          id: 'n-text',
          name: '立即登录',
          type: 'TEXT',
          visible: true,
          zIndex: 0,
          rect: { x: 24, y: 100, width: 200, height: 48 },
          absRect: { x: 24, y: 100, width: 200, height: 48 },
          fills: [{ type: 'SOLID', color: '#1F2329' }],
          text: { characters: '立即登录', fontSize: 16, fontName: { family: 'PingFang SC', style: 'Semibold' } },
        },
      ],
    },
  ],
}

function attachPanel(bridge) {
  return new Promise((resolve, reject) => {
    const client = new WebSocket(`ws://127.0.0.1:${bridge.boundPort}`)
    client.on('error', reject)
    client.once('open', () => {
      client.send(JSON.stringify({ type: 'hello', pluginVersion: '1.0.0' }))
      client.on('message', (raw) => {
        const message = JSON.parse(String(raw))
        if (message.type === 'rpc' && message.method === 'get_selection_snapshot') {
          client.send(JSON.stringify({ type: 'rpc-result', id: message.id, ok: true, result: SNAPSHOT }))
        } else if (message.type === 'rpc' && message.method === 'list_top_frames') {
          client.send(
            JSON.stringify({
              type: 'rpc-result',
              id: message.id,
              ok: true,
              result: {
                page: { id: 'p-home', name: '首页' },
                frames: [{ id: 'n-frame', name: '首页', type: 'FRAME', x: 0, y: 0, width: 430, height: 932, visible: true, selected: true }],
              },
            }),
          )
        }
      })
      resolve(client)
    })
  })
}

test('apply 注册三个工具并返回 bridge', async () => {
  const { ctx, tools } = createCtx()
  const bridge = apply(ctx, { port: 0 })
  await waitFor(() => bridge.listening)
  try {
    assert.deepEqual(
      tools.map((tool) => tool.name),
      ['jsdesign_status', 'jsdesign_selection', 'jsdesign_list_frames'],
    )
    for (const tool of tools) {
      assert.equal(tool.parameters.type, 'object')
      const rendered = tool.output.render({}, { text: 'x' })
      assert.deepEqual(rendered, [{ type: 'text', text: 'x' }])
    }
    const selectionTool = tools.find((tool) => tool.name === 'jsdesign_selection')
    assert.equal(selectionTool.parameters.properties.maxDepth.type, 'integer')
    assert.equal(selectionTool.parameters.additionalProperties, false)
  } finally {
    await bridge.stop()
  }
})

test('jsdesign_status 报告已连接与当前文件页面', async () => {
  const { ctx, tools } = createCtx()
  const bridge = apply(ctx, { port: 0 })
  await waitFor(() => bridge.listening)
  let client = null
  try {
    client = await attachPanel(bridge)
    client.send(
      JSON.stringify({
        type: 'context',
        context: {
          document: { id: 'doc-1', name: '星物联小程序' },
          page: { id: 'p-home', name: '首页' },
          selectionCount: 1,
          selection: [{ id: 'n-frame', name: '首页', type: 'FRAME' }],
        },
      }),
    )
    await new Promise((resolve) => setTimeout(resolve, 30))
    const statusTool = tools.find((tool) => tool.name === 'jsdesign_status')
    const value = await statusTool.execute({})
    assert.match(value.text, /已连接/)
    assert.match(value.text, /星物联小程序/)
    assert.match(value.text, /首页/)
    assert.equal(value.status.connected, true)
  } finally {
    if (client) client.close()
    await bridge.stop()
  }
})

test('jsdesign_selection 返回 Markdown 并落盘完整 JSON', async () => {
  const { ctx, tools } = createCtx()
  const bridge = apply(ctx, { port: 0 })
  await waitFor(() => bridge.listening)
  let client = null
  try {
    client = await attachPanel(bridge)
    const tool = tools.find((item) => item.name === 'jsdesign_selection')
    const value = await tool.execute({})
    assert.match(value.text, /即时设计 · 文件「星物联小程序」/)
    assert.match(value.text, /\[FRAME\] 首页/)
    assert.match(value.text, /完整快照 JSON：/)
    assert.ok(value.bytes > 0)
    const saved = JSON.parse(await readFile(value.snapshotPath, 'utf8'))
    assert.equal(saved.format, 'jsdesign-snapshot/1')
    assert.equal(saved.roots[0].name, '首页')
  } finally {
    if (client) client.close()
    await bridge.stop()
  }
})

test('jsdesign_list_frames 返回页面画板列表', async () => {
  const { ctx, tools } = createCtx()
  const bridge = apply(ctx, { port: 0 })
  await waitFor(() => bridge.listening)
  let client = null
  try {
    client = await attachPanel(bridge)
    const tool = tools.find((item) => item.name === 'jsdesign_list_frames')
    const value = await tool.execute({})
    assert.match(value.text, /当前页面：首页/)
    assert.match(value.text, /430×932/)
    assert.match(value.text, /已选中/)
  } finally {
    if (client) client.close()
    await bridge.stop()
  }
})

test('未连接面板时 jsdesign_selection 报错给出接入步骤', async () => {
  const { ctx, tools } = createCtx()
  const bridge = apply(ctx, { port: 0 })
  await waitFor(() => bridge.listening)
  try {
    const tool = tools.find((item) => item.name === 'jsdesign_selection')
    await assert.rejects(tool.execute({}), /面板未连接/)
  } finally {
    await bridge.stop()
  }
})
