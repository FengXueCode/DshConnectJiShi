/**
 * 即时设计桥 · DSH Host 插件
 *
 * 在 127.0.0.1:<port> 上提供 WebSocket 桥接服务，接收即时设计插件面板
 * 推送的选区上下文，并把 DSH 工具的请求转成面板 RPC。
 */
import { WebSocketServer } from 'ws'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { renderSnapshotMarkdown, renderFramesMarkdown } from './format.js'

export const name = 'jsdesign-bridge'
export const inject = ['tools']

const VERSION = '1.0.0'
const DEFAULT_PORT = 38460
const RPC_TIMEOUT_MS = 20000

/* ------------------------------ 桥接服务 ------------------------------ */

export class Bridge {
  constructor(options = {}) {
    const raw = options.port !== undefined && options.port !== null && options.port !== ''
      ? options.port
      : process.env.JSDESIGN_BRIDGE_PORT
    const parsed = Number(raw)
    this.requestedPort = Number.isInteger(parsed) && parsed >= 0 && parsed <= 65535 ? parsed : DEFAULT_PORT
    this.boundPort = this.requestedPort
    this.server = null
    this.socket = null
    this.listening = false
    this.lastError = null
    this.seq = 0
    this.pending = new Map()
    this.context = null
    this.clientVersion = null
    this.connectedAt = null
  }

  start() {
    return new Promise((resolve) => {
      let settle = false
      const done = () => {
        if (settle) return
        settle = true
        resolve(this)
      }
      try {
        this.server = new WebSocketServer({ port: this.requestedPort, host: '127.0.0.1' })
      } catch (err) {
        this.lastError = err.message
        done()
        return
      }
      this.server.on('listening', () => {
        const address = this.server.address()
        this.boundPort = address && typeof address === 'object' ? address.port : this.requestedPort
        this.listening = true
        this.lastError = null
        done()
      })
      this.server.on('error', (err) => {
        this.listening = false
        this.lastError = err.message
        done()
      })
      this.server.on('connection', (socket) => this.attach(socket))
    })
  }

  attach(socket) {
    if (this.socket && this.socket !== socket) {
      try {
        this.socket.close(4000, 'replaced by a newer panel')
      } catch (_) {
        /* ignore */
      }
    }
    this.socket = socket
    socket.on('message', (raw) => this.onMessage(socket, raw))
    socket.on('error', () => {
      /* 面板关闭时的 ECONNRESET，忽略 */
    })
    socket.on('close', () => {
      if (this.socket !== socket) return
      this.socket = null
      this.connectedAt = null
      this.context = null
      this.clientVersion = null
      const pending = Array.from(this.pending.values())
      this.pending.clear()
      pending.forEach((entry) => {
        clearTimeout(entry.timer)
        entry.reject(new Error('即时设计面板已断开连接'))
      })
    })
    this.send({ type: 'welcome', bridgeVersion: VERSION, port: this.boundPort })
  }

  send(message) {
    if (!this.socket || this.socket.readyState !== 1) return false
    try {
      this.socket.send(JSON.stringify(message))
      return true
    } catch (_) {
      return false
    }
  }

  onMessage(socket, raw) {
    if (socket !== this.socket) return
    let message = null
    try {
      message = JSON.parse(String(raw))
    } catch (_) {
      return
    }
    if (!message || typeof message !== 'object') return
    if (message.type === 'hello') {
      this.clientVersion = message.pluginVersion || null
      this.connectedAt = Date.now()
      if (message.context) this.context = message.context
      return
    }
    if (message.type === 'context') {
      this.context = message.context || null
      if (!this.connectedAt) this.connectedAt = Date.now()
      return
    }
    if (message.type === 'rpc-result' && message.id) {
      const entry = this.pending.get(message.id)
      if (!entry) return
      this.pending.delete(message.id)
      clearTimeout(entry.timer)
      if (message.ok) entry.resolve(message.result)
      else entry.reject(new Error(message.error || '即时设计面板返回错误'))
    }
  }

  call(method, params = {}, timeoutMs = RPC_TIMEOUT_MS) {
    if (!this.socket || this.socket.readyState !== 1) {
      return Promise.reject(
        new Error(
          '即时设计面板未连接：请在 Chrome 打开 js.design 文件，点击「插件 → 即时设计桥」打开面板，并确认面板显示「已连接 DSH」。',
        ),
      )
    }
    const id = `rpc-${Date.now()}-${++this.seq}`
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`即时设计面板响应超时（${timeoutMs}ms），请在面板中确认画布已选中图层`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      if (!this.send({ type: 'rpc', id, method, params })) {
        this.pending.delete(id)
        clearTimeout(timer)
        reject(new Error('无法把请求发送给即时设计面板（连接可能已断开）'))
      }
    })
  }

  status() {
    return {
      listening: this.listening,
      port: this.boundPort,
      error: this.lastError,
      connected: !!this.socket && this.socket.readyState === 1,
      clientVersion: this.clientVersion,
      connectedAt: this.connectedAt,
      context: this.context,
    }
  }

  async stop() {
    const pending = Array.from(this.pending.values())
    this.pending.clear()
    pending.forEach((entry) => {
      clearTimeout(entry.timer)
      entry.reject(new Error('插件已停止'))
    })
    if (this.socket) {
      try {
        this.socket.close(1001, 'plugin stopped')
      } catch (_) {
        /* ignore */
      }
      this.socket = null
    }
    if (this.server) {
      const server = this.server
      this.server = null
      await new Promise((resolve) => server.close(() => resolve()))
    }
    this.listening = false
  }
}

/* -------------------------------- 工具 -------------------------------- */

export function apply(ctx, config) {
  const bridge = new Bridge(config || {})
  bridge.start().then(() => {
    if (bridge.lastError) {
      ctx.logger?.warn?.(`[jsdesign-bridge] 端口 ${bridge.requestedPort} 监听失败：${bridge.lastError}`)
    } else {
      ctx.logger?.info?.(`[jsdesign-bridge] 桥接服务已监听 ws://127.0.0.1:${bridge.boundPort}`)
    }
  })

  ctx.effect(() => () => {
    bridge.stop().catch(() => {})
  })

  registerTools(ctx, bridge)
  return bridge
}

function registerTools(ctx, bridge) {
  const noArgs = { type: 'object', properties: {}, additionalProperties: false }
  const textOutput = (getText) => ({
    schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: true },
    render: (args, value) => [{ type: 'text', text: getText(value) }],
  })

  ctx.tools.register({
    name: 'jsdesign_status',
    description:
      '即时设计（js.design）画布桥状态：桥接服务是否监听、插件面板是否已连接、当前文件 / 页面 / 选区概览。在写或改页面代码前，用它确认能拿到即时设计上下文；未连接时会返回具体的接入步骤。',
    parameters: noArgs,
    output: textOutput((value) => value.text),
    async execute() {
      const status = bridge.status()
      return { text: renderStatus(status), status }
    },
  })

  ctx.tools.register({
    name: 'jsdesign_selection',
    description:
      '读取即时设计画布中用户当前选中的画板/图层，返回固定格式的图层快照：层级结构、每个元素的相对/绝对位置、尺寸、字号、字体、文字色、填充/背景色、圆角、描边、阴影、自动布局与约束、组件实例信息，以及全局 tokens（色彩/字号/字体/圆角/间距）。用于以「即时设计」为上下文生成或修改页面。完整 JSON 会落盘，返回里给出路径。画布没有选中任何图层时会报错。',
    parameters: {
      type: 'object',
      properties: {
        nodeId: {
          type: 'string',
          description: '可选：只导出指定图层/画板的 id（例如页面里的大画板），省略则导出画布当前选区里选中的图层。',
        },
        maxDepth: {
          type: 'integer',
          minimum: 1,
          maximum: 200,
          description: '可选：最大嵌套层级，默认 40。层级极深时用于缩小导出体积。',
        },
      },
      additionalProperties: false,
    },
    output: textOutput((value) => value.text),
    async execute(args = {}) {
      const params = {}
      if (typeof args.nodeId === 'string' && args.nodeId.trim()) params.nodeId = args.nodeId.trim()
      if (Number.isInteger(args.maxDepth) && args.maxDepth > 0) params.maxDepth = args.maxDepth
      const snapshot = await bridge.call('get_selection_snapshot', params)
      if (!snapshot || snapshot.format !== 'jsdesign-snapshot/1') {
        throw new Error(`即时设计面板返回了无法识别的数据（format=${snapshot && snapshot.format}）`)
      }
      const markdown = renderSnapshotMarkdown(snapshot)
      const saved = await saveSnapshot(snapshot)
      const text = `${markdown}\n\n完整快照 JSON：${saved.path}（${saved.bytes} 字节，格式 jsdesign-snapshot/1）`
      return { text, snapshotPath: saved.path, bytes: saved.bytes }
    },
  })

  ctx.tools.register({
    name: 'jsdesign_list_frames',
    description:
      '列出即时设计当前页面里的所有顶层图层（画板/分组）及其 id、尺寸、位置、是否被选中、是否隐藏。当用户没有选中任何图层、或想按名字定位某个画板时，先调用它拿到 nodeId，再调用 jsdesign_selection 精确导出该画板。',
    parameters: noArgs,
    output: textOutput((value) => value.text),
    async execute() {
      const result = await bridge.call('list_top_frames', {})
      return { text: renderFramesMarkdown(result) }
    },
  })
}

async function saveSnapshot(snapshot) {
  const safePage = String(snapshot.page?.name || 'page')
    .replace(/[^\w\u4e00-\u9fa5-]+/g, '-')
    .slice(0, 40)
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const path = join(tmpdir(), `jsdesign-snapshot-${safePage}-${stamp}.json`)
  const json = JSON.stringify(snapshot, null, 2)
  await writeFile(path, json, 'utf8')
  return { path, bytes: Buffer.byteLength(json) }
}

function renderStatus(status) {
  const lines = []
  lines.push(status.connected ? '即时设计桥：已连接插件面板' : '即时设计桥：面板未连接')
  lines.push(
    `桥接服务：ws://127.0.0.1:${status.port}（${status.listening ? '监听中' : '未监听'}）` +
      (status.error ? `，错误：${status.error}` : ''),
  )
  if (!status.connected) {
    lines.push('')
    lines.push('接入步骤：')
    lines.push('1. 在 Chrome 打开 https://js.design 并打开目标文件；')
    lines.push('2. 顶部菜单「插件 → 即时设计桥」，面板应显示「已连接 DSH」；')
    lines.push('3. 在画布中选中画板或图层，然后调用 jsdesign_selection。')
    return lines.join('\n')
  }
  const context = status.context || {}
  if (context.document) lines.push(`当前文件：${context.document.name || '(未命名)'}（${context.document.id || '?'}）`)
  if (context.page) lines.push(`当前页面：${context.page.name || '(未命名)'}（${context.page.id || '?'}）`)
  if (typeof context.selectionCount === 'number') {
    lines.push(`已选中：${context.selectionCount} 个图层`)
    const selection = Array.isArray(context.selection) ? context.selection : []
    selection.slice(0, 10).forEach((node) => {
      lines.push(`  - ${node.name || '(未命名)'} [${node.type || '?'}] id=${node.id}`)
    })
    if (selection.length > 10) lines.push(`  …还有 ${selection.length - 10} 个`)
  }
  if (status.clientVersion) lines.push(`面板版本：${status.clientVersion}`)
  lines.push('')
  lines.push('提示：直接调用 jsdesign_selection 即可导出选区快照；选区为空时先用 jsdesign_list_frames 选画板。')
  return lines.join('\n')
}
