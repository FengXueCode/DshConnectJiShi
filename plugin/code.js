/**
 * 即时设计桥 · 插件主线程（沙箱）
 *
 * 读取当前选中节点，序列化为固定格式 jsdesign-snapshot/1。
 * 面板（ui.html）通过 WebSocket 与 DSH 插件通信，这里只负责响应 RPC。
 */
/* global jsDesign, __html__ */
'use strict'

var FORMAT = 'jsdesign-snapshot/1'
var DEFAULTS = { maxDepth: 40, maxCharacters: 2000 }

jsDesign.showUI(__html__, { width: 380, height: 470 })

jsDesign.ui.onmessage = function (msg) {
  if (!msg || typeof msg !== 'object') return
  if (msg.type === 'ui-ready') {
    postContext()
    return
  }
  if (msg.type !== 'rpc' || !msg.id || !msg.method) return
  Promise.resolve()
    .then(function () {
      return handleMethod(msg.method, msg.params || {})
    })
    .then(function (result) {
      post({ type: 'rpc-result', id: msg.id, ok: true, result: result })
    })
    .catch(function (err) {
      post({
        type: 'rpc-result',
        id: msg.id,
        ok: false,
        error: err && err.message ? err.message : String(err),
      })
    })
}

try {
  if (typeof jsDesign.on === 'function') {
    jsDesign.on('selectionchange', function () {
      postContext()
    })
    jsDesign.on('currentpagechange', function () {
      postContext()
    })
  }
} catch (_) {
  /* 旧版本 API 没有事件，面板会轮询 */
}

function post(message) {
  try {
    jsDesign.ui.postMessage(message)
  } catch (_) {
    /* 面板已关闭 */
  }
}

function postContext() {
  try {
    var page = jsDesign.currentPage
    var selection = (page && page.selection) || []
    post({
      type: 'context',
      documentName: jsDesign.root ? jsDesign.root.name : '',
      documentId: jsDesign.root ? jsDesign.root.id : '',
      pageName: page ? page.name : '',
      pageId: page ? page.id : '',
      selectionCount: selection.length,
      selection: selection.slice(0, 20).map(function (n) {
        return { id: n.id, name: n.name, type: n.type }
      }),
    })
  } catch (_) {
    /* ignore */
  }
}

function handleMethod(method, params) {
  switch (method) {
    case 'ping':
      return Promise.resolve({ pong: true, version: '1.0.0', at: Date.now() })
    case 'get_context':
      return Promise.resolve(getContext())
    case 'list_top_frames':
      return Promise.resolve(listTopFrames())
    case 'get_selection_snapshot':
      return Promise.resolve(buildSnapshot(params || {}))
    default:
      return Promise.reject(new Error('未知方法：' + method))
  }
}

function getContext() {
  var page = jsDesign.currentPage
  var selection = (page && page.selection) || []
  return {
    document: { id: jsDesign.root ? jsDesign.root.id : '', name: jsDesign.root ? jsDesign.root.name : '' },
    page: { id: page ? page.id : '', name: page ? page.name : '' },
    selectionCount: selection.length,
    selection: selection.map(function (n) {
      return { id: n.id, name: n.name, type: n.type }
    }),
  }
}

function listTopFrames() {
  var page = jsDesign.currentPage
  var selectionIds = {}
  ;((page && page.selection) || []).forEach(function (n) {
    selectionIds[n.id] = true
  })
  var frames = ((page && page.children) || []).map(function (child) {
    return {
      id: child.id,
      name: child.name,
      type: child.type,
      x: numberOr(child.x, 0),
      y: numberOr(child.y, 0),
      width: numberOr(child.width, 0),
      height: numberOr(child.height, 0),
      visible: child.visible !== false,
      selected: !!selectionIds[child.id],
    }
  })
  return {
    page: { id: page ? page.id : '', name: page ? page.name : '' },
    frames: frames,
  }
}

function buildSnapshot(params) {
  var maxDepth = typeof params.maxDepth === 'number' && params.maxDepth > 0
    ? Math.min(Math.round(params.maxDepth), 200)
    : DEFAULTS.maxDepth
  var roots = resolveRoots(params.nodeId)
  var collected = {
    colors: [],
    fontSizes: [],
    fontFamilies: [],
    radii: [],
    spacings: [],
  }
  var stats = { nodes: 0, textNodes: 0, instanceNodes: 0, images: 0, hidden: 0, depthLimited: 0 }
  var descendants = roots.map(function (node, index) {
    return serializeNode(node, {
      depth: 0,
      maxDepth: maxDepth,
      parentAbs: { x: 0, y: 0 },
      zIndex: index,
      parentPath: '',
      stats: stats,
      collected: collected,
      stack: [],
    })
  })
  return {
    format: FORMAT,
    generatedAt: new Date().toISOString(),
    document: { id: jsDesign.root ? jsDesign.root.id : '', name: jsDesign.root ? jsDesign.root.name : '' },
    page: {
      id: jsDesign.currentPage ? jsDesign.currentPage.id : '',
      name: jsDesign.currentPage ? jsDesign.currentPage.name : '',
    },
    source: params.nodeId ? 'node' : 'selection',
    options: { maxDepth: maxDepth },
    stats: stats,
    tokens: {
      colors: unique(collected.colors),
      fontSizes: uniqueSort(collected.fontSizes),
      fontFamilies: unique(collected.fontFamilies),
      radii: uniqueSort(collected.radii),
      spacings: uniqueSort(collected.spacings),
    },
    roots: descendants,
  }
}

function resolveRoots(nodeId) {
  if (nodeId) {
    var node = jsDesign.getNodeById(nodeId)
    if (!node) throw new Error('未找到节点：' + nodeId)
    return [node]
  }
  var selection = (jsDesign.currentPage && jsDesign.currentPage.selection) || []
  if (selection.length === 0) {
    throw new Error('当前没有选中图层：请先在即时设计画布中选中目标画板或图层')
  }
  return Array.prototype.slice.call(selection)
}

function serializeNode(node, ctx) {
  ctx.stats.nodes += 1
  var visible = read(node, 'visible') !== false
  if (!visible) ctx.stats.hidden += 1
  var out = {
    id: node.id,
    name: node.name,
    type: node.type,
    visible: visible,
    zIndex: ctx.zIndex,
  }
  if (read(node, 'locked') === true) out.locked = true

  var x = numberOr(read(node, 'x'), 0)
  var y = numberOr(read(node, 'y'), 0)
  var width = numberOr(read(node, 'width'), 0)
  var height = numberOr(read(node, 'height'), 0)
  var absX = ctx.parentAbs.x + x
  var absY = ctx.parentAbs.y + y
  out.rect = { x: x, y: y, width: width, height: height }
  out.absRect = { x: round2(absX), y: round2(absY), width: width, height: height }

  var rotation = read(node, 'rotation')
  if (typeof rotation === 'number' && rotation) out.rotation = round2(rotation)
  var opacity = read(node, 'opacity')
  if (typeof opacity === 'number' && opacity < 1) out.opacity = round2(opacity)
  var blendMode = read(node, 'blendMode')
  if (blendMode && blendMode !== 'PASS_THROUGH' && blendMode !== 'NORMAL') out.blendMode = blendMode

  var layoutMode = read(node, 'layoutMode')
  if (layoutMode && layoutMode !== 'NONE') {
    out.layout = {
      mode: layoutMode,
      primaryAxisSizingMode: read(node, 'primaryAxisSizingMode'),
      counterAxisSizingMode: read(node, 'counterAxisSizingMode'),
      primaryAxisAlignItems: read(node, 'primaryAxisAlignItems'),
      counterAxisAlignItems: read(node, 'counterAxisAlignItems'),
      itemSpacing: numberOr(read(node, 'itemSpacing'), 0),
      padding: {
        top: numberOr(read(node, 'paddingTop'), 0),
        right: numberOr(read(node, 'paddingRight'), 0),
        bottom: numberOr(read(node, 'paddingBottom'), 0),
        left: numberOr(read(node, 'paddingLeft'), 0),
      },
      layoutAlign: read(node, 'layoutAlign'),
      layoutGrow: read(node, 'layoutGrow'),
      layoutPositioning: read(node, 'layoutPositioning'),
      clipsContent: read(node, 'clipsContent') === true,
    }
    ;['itemSpacing', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'].forEach(function (key) {
      var value = read(node, key)
      if (typeof value === 'number' && key !== 'itemSpacing') collectedPush(ctx, 'spacings', round2(value))
    })
    if (typeof out.layout.itemSpacing === 'number') collectedPush(ctx, 'spacings', out.layout.itemSpacing)
  } else if (read(node, 'clipsContent') === true) {
    out.clipsContent = true
  }

  var fills = read(node, 'fills')
  if (Array.isArray(fills)) {
    out.fills = paints(fills, ctx)
    if (fills.some(function (p) { return p && p.type === 'IMAGE' })) ctx.stats.images += 1
  }
  var strokes = read(node, 'strokes')
  if (Array.isArray(strokes) && strokes.length) {
    out.strokes = paints(strokes, ctx)
    var weight = read(node, 'strokeWeight')
    if (typeof weight === 'number') out.strokeWeight = round2(weight)
    var align = read(node, 'strokeAlign')
    if (align) out.strokeAlign = align
    var dash = read(node, 'dashPattern')
    if (Array.isArray(dash) && dash.length) out.dashPattern = dash
  }

  var radius = read(node, 'cornerRadius')
  if (typeof radius === 'number' && radius > 0) {
    out.cornerRadius = round2(radius)
    collectedPush(ctx, 'radii', out.cornerRadius)
  }
  var radii = {}
  ;['topLeft', 'topRight', 'bottomRight', 'bottomLeft'].forEach(function (corner) {
    var key = corner + 'Radius'
    var value = read(node, key)
    if (typeof value === 'number') radii[corner] = round2(value)
  })
  if (Object.keys(radii).length) {
    out.cornerRadii = radii
    Object.keys(radii).forEach(function (corner) {
      if (radii[corner] > 0) collectedPush(ctx, 'radii', radii[corner])
    })
  }

  var effects = read(node, 'effects')
  if (Array.isArray(effects) && effects.length) {
    out.effects = effects.map(serializeEffect).filter(Boolean)
  }
  var constraints = read(node, 'constraints')
  if (constraints && typeof constraints === 'object') {
    out.constraints = { horizontal: constraints.horizontal, vertical: constraints.vertical }
  }
  if (read(node, 'clipsContent') === true && !out.layout) out.clipsContent = true

  if (node.type === 'COMPONENT' || node.type === 'COMPONENT_SET') {
    out.isComponent = true
  }
  if (node.type === 'INSTANCE') {
    ctx.stats.instanceNodes += 1
    out.isInstance = true
    try {
      var main = node.mainComponent
      if (main) {
        out.mainComponent = { id: main.id, name: main.name }
        if (main.parent && main.parent.type === 'COMPONENT_SET') {
          out.componentSet = { id: main.parent.id, name: main.parent.name }
        }
      }
    } catch (_) {
      /* detached */
    }
  }

  if (node.type === 'TEXT') {
    ctx.stats.textNodes += 1
    out.text = serializeText(node, ctx)
  }

  var children = read(node, 'children')
  if (Array.isArray(children) && children.length) {
    out.childCount = children.length
    if (ctx.depth >= ctx.maxDepth) {
      out.childrenTruncated = true
      ctx.stats.depthLimited += 1
    } else {
      out.children = []
      var childAbs = { x: absX, y: absY }
      for (var i = 0; i < children.length; i += 1) {
        var child = children[i]
        if (read(child, 'visible') === false) {
          ctx.stats.hidden += 1
          continue
        }
        out.children.push(
          serializeNode(child, {
            depth: ctx.depth + 1,
            maxDepth: ctx.maxDepth,
            parentAbs: childAbs,
            zIndex: i,
            parentPath: '',
            stats: ctx.stats,
            collected: ctx.collected,
            stack: ctx.stack,
          }),
        )
      }
    }
  }
  return out
}

function serializeText(node, ctx) {
  var out = {}
  var characters = read(node, 'characters')
  if (typeof characters === 'string') {
    if (characters.length > DEFAULTS.maxCharacters) {
      out.characters = characters.slice(0, DEFAULTS.maxCharacters)
      out.charactersTruncated = true
    } else {
      out.characters = characters
    }
  }
  var fontName = read(node, 'fontName')
  if (fontName && typeof fontName === 'object') {
    out.fontName = { family: fontName.family, style: fontName.style }
    collectedPush(ctx, 'fontFamilies', fontName.family + '/' + fontName.style)
  } else if (read(node, 'fontName') === undefined && characters !== undefined) {
    out.mixedFonts = true
  }
  var fontSize = read(node, 'fontSize')
  if (typeof fontSize === 'number') {
    out.fontSize = round2(fontSize)
    collectedPush(ctx, 'fontSizes', out.fontSize)
  }
  var lineHeight = read(node, 'lineHeight')
  if (lineHeight && typeof lineHeight === 'object') {
    out.lineHeight = { unit: lineHeight.unit, value: round2(lineHeight.value) }
  }
  var letterSpacing = read(node, 'letterSpacing')
  if (letterSpacing && typeof letterSpacing === 'object') {
    out.letterSpacing = { unit: letterSpacing.unit, value: round2(letterSpacing.value) }
  }
  ;['textAlignHorizontal', 'textAlignVertical', 'textCase', 'textDecoration', 'textAutoResize'].forEach(
    function (key) {
      var value = read(node, key)
      if (value) out[key] = value
    },
  )
  return out
}

function paints(list, ctx) {
  var result = []
  for (var i = 0; i < list.length; i += 1) {
    var paint = serializePaint(list[i])
    if (!paint) continue
    if (paint.visible === false) continue
    if (!ctx._imageSeen && paint.type === 'IMAGE') ctx._imageSeen = true
    if (typeof paint.color === 'string') {
      collectedPush(ctx, 'colors', paint.color)
    }
    if (Array.isArray(paint.gradientStops)) {
      paint.gradientStops.forEach(function (stop) {
        if (stop.color) collectedPush(ctx, 'colors', stop.color)
      })
    }
    result.push(paint)
  }
  return result
}

function serializePaint(paint) {
  if (!paint || typeof paint !== 'object') return null
  var out = { type: paint.type }
  if (paint.visible === false) out.visible = false
  if (typeof paint.opacity === 'number' && paint.opacity < 1) out.opacity = round2(paint.opacity)
  if (paint.type === 'SOLID' && paint.color) {
    out.color = hex(paint.color)
    out.rgba = rgba(paint.color, paint.opacity)
  } else if (paint.type === 'IMAGE') {
    out.imageHash = paint.imageHash
    if (paint.scaleMode) out.scaleMode = paint.scaleMode
  } else if (typeof paint.type === 'string' && paint.type.indexOf('GRADIENT') === 0) {
    out.gradientStops = (paint.gradientStops || []).map(function (stop) {
      return {
        position: round2(stop.position),
        color: hex(stop.color),
        rgba: rgba(stop.color, stop.color && stop.color.a),
      }
    })
  }
  return out
}

function serializeEffect(effect) {
  if (!effect || typeof effect !== 'object') return null
  var out = { type: effect.type }
  if (effect.visible === false) out.visible = false
  if (typeof effect.radius === 'number') out.radius = round2(effect.radius)
  if (effect.color) {
    out.color = hex(effect.color)
    out.rgba = rgba(effect.color)
  }
  if (effect.offset) {
    out.offset = { x: round2(numberOr(effect.offset.x, 0)), y: round2(numberOr(effect.offset.y, 0)) }
  }
  if (typeof effect.spread === 'number' && effect.spread) out.spread = round2(effect.spread)
  return out
}

/* ------------------------------ helpers ------------------------------ */

function read(node, key) {
  try {
    var value = node[key]
    if (value === undefined) return undefined
    if (typeof jsDesign.mixed !== 'undefined' && value === jsDesign.mixed) return undefined
    return value
  } catch (_) {
    return undefined
  }
}

function numberOr(value, fallback) {
  return typeof value === 'number' && isFinite(value) ? value : fallback
}

function round2(value) {
  return Math.round(value * 100) / 100
}

function hex(color) {
  if (!color) return undefined
  var r = Math.round((color.r || 0) * 255)
  var g = Math.round((color.g || 0) * 255)
  var b = Math.round((color.b || 0) * 255)
  function h(n) {
    var s = n.toString(16)
    return s.length < 2 ? '0' + s : s
  }
  return ('#' + h(r) + h(g) + h(b)).toUpperCase()
}

function rgba(color, alphaOverride) {
  if (!color) return undefined
  var r = Math.round((color.r || 0) * 255)
  var g = Math.round((color.g || 0) * 255)
  var b = Math.round((color.b || 0) * 255)
  var a = typeof alphaOverride === 'number' ? alphaOverride : typeof color.a === 'number' ? color.a : 1
  return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + round2(a) + ')'
}

function collectedPush(ctx, key, value) {
  if (value === undefined || value === null || value === '') return
  ctx.collected[key].push(value)
}

function unique(list) {
  var seen = {}
  var out = []
  for (var i = 0; i < list.length; i += 1) {
    var key = String(list[i])
    if (seen[key]) continue
    seen[key] = true
    out.push(list[i])
  }
  return out
}

function uniqueSort(list) {
  return unique(list).sort(function (a, b) {
    return Number(a) - Number(b)
  })
}
