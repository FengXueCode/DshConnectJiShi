import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { Bridge } from '../index.js'

async function startBridge() {
  const bridge = new Bridge({ port: 0 })
  await bridge.start()
  assert.equal(bridge.listening, true)
  return bridge
}

/** 带消息缓冲的面板客户端：避免 welcome 消息在测试注册监听前丢失 */
async function connectPanel(bridge) {
  const client = new WebSocket(`ws://127.0.0.1:${bridge.boundPort}`)
  const queue = []
  const waiters = []
  client.on('message', (raw) => {
    const message = JSON.parse(String(raw))
    const waiter = waiters.shift()
    if (waiter) waiter(message)
    else queue.push(message)
  })
  const panel = {
    client,
    next() {
      if (queue.length) return Promise.resolve(queue.shift())
      return new Promise((resolve) => waiters.push(resolve))
    },
  }
  await once(client, 'open')
  const welcome = await panel.next()
  assert.equal(welcome.type, 'welcome')
  client.send(JSON.stringify({ type: 'hello', pluginVersion: '1.0.0', context: null }))
  return panel
}

test('RPC 往返：bridge.call 得到面板返回的结果', async () => {
  const bridge = await startBridge()
  const panel = await connectPanel(bridge)
  try {
    const pending = bridge.call('get_selection_snapshot', {})
    const request = await panel.next()
    assert.equal(request.type, 'rpc')
    assert.equal(request.method, 'get_selection_snapshot')
    panel.client.send(
      JSON.stringify({
        type: 'rpc-result',
        id: request.id,
        ok: true,
        result: { format: 'jsdesign-snapshot/1', roots: [] },
      }),
    )
    const snapshot = await pending
    assert.equal(snapshot.format, 'jsdesign-snapshot/1')
  } finally {
    panel.client.close()
    await bridge.stop()
  }
})

test('面板返回失败时 call 抛出错误信息', async () => {
  const bridge = await startBridge()
  const panel = await connectPanel(bridge)
  try {
    const pending = bridge.call('get_selection_snapshot', {})
    const request = await panel.next()
    panel.client.send(JSON.stringify({ type: 'rpc-result', id: request.id, ok: false, error: '没有选中图层' }))
    await assert.rejects(pending, /没有选中图层/)
  } finally {
    panel.client.close()
    await bridge.stop()
  }
})

test('面板未响应时按超时拒绝', async () => {
  const bridge = await startBridge()
  const panel = await connectPanel(bridge)
  try {
    await assert.rejects(bridge.call('get_context', {}, 80), /超时/)
  } finally {
    panel.client.close()
    await bridge.stop()
  }
})

test('面板未连接时直接给出接入提示', async () => {
  const bridge = await startBridge()
  try {
    await assert.rejects(bridge.call('get_selection_snapshot', {}), /面板未连接/)
  } finally {
    await bridge.stop()
  }
})

test('context 消息进入 status', async () => {
  const bridge = await startBridge()
  const panel = await connectPanel(bridge)
  try {
    panel.client.send(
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
    const status = bridge.status()
    assert.equal(status.connected, true)
    assert.equal(status.context.document.name, '星物联小程序')
    assert.equal(status.context.selection[0].id, 'n-frame')
  } finally {
    panel.client.close()
    await bridge.stop()
  }
})

test('面板断开后连接状态复位', async () => {
  const bridge = await startBridge()
  const panel = await connectPanel(bridge)
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(bridge.status().connected, true)
  panel.client.close()
  await once(panel.client, 'close')
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(bridge.status().connected, false)
  await bridge.stop()
})

test('第二个面板会替换掉旧连接', async () => {
  const bridge = await startBridge()
  const first = await connectPanel(bridge)
  const firstClosed = once(first.client, 'close')
  const second = await connectPanel(bridge)
  try {
    await firstClosed
    assert.equal(bridge.status().connected, true)
  } finally {
    second.client.close()
    await bridge.stop()
  }
})
