/**
 * jsdesign-snapshot/1 → Markdown 渲染（纯函数，便于单测）
 */

const TYPE_LABEL = {
  FRAME: 'FRAME',
  GROUP: 'GROUP',
  TEXT: 'TEXT',
  RECTANGLE: 'RECT',
  ELLIPSE: 'ELLIPSE',
  VECTOR: 'VECTOR',
  LINE: 'LINE',
  COMPONENT: 'COMPONENT',
  COMPONENT_SET: 'COMPONENT_SET',
  INSTANCE: 'INSTANCE',
  BOOLEAN_OPERATION: 'BOOLEAN',
  SLICE: 'SLICE',
  STAR: 'STAR',
  POLYGON: 'POLYGON',
}

export function renderSnapshotMarkdown(snapshot, options = {}) {
  const maxNodes = Number.isInteger(options.maxNodes) && options.maxNodes > 0 ? options.maxNodes : 400
  const maxText = Number.isInteger(options.maxText) && options.maxText > 0 ? options.maxText : 60
  const lines = []
  const stats = snapshot.stats || {}
  const docName = snapshot.document?.name || '(未命名文件)'
  const pageName = snapshot.page?.name || '(未命名页面)'
  const roots = Array.isArray(snapshot.roots) ? snapshot.roots : []
  const rootNames = roots.map((node) => node.name || node.id).join('、')

  lines.push(`即时设计 · 文件「${docName}」/ 页面「${pageName}」`)
  lines.push(
    snapshot.source === 'node'
      ? `节点：${rootNames}`
      : `选区 ${roots.length} 个图层：${rootNames}`,
  )
  lines.push('')

  let printed = 0
  let omitted = 0
  const walk = (node, depth) => {
    if (printed >= maxNodes) {
      omitted += 1
      return
    }
    printed += 1
    lines.push(`${'  '.repeat(depth)}${describeNode(node, maxText)}`)
    if (node.childrenTruncated) {
      lines.push(`${'  '.repeat(depth + 1)}…（该图层层级较深，已按 maxDepth 截断）`)
    }
    const children = Array.isArray(node.children) ? node.children : []
    for (const child of children) {
      if (printed >= maxNodes) {
        omitted += 1
        continue
      }
      walk(child, depth + 1)
    }
  }
  for (const root of roots) walk(root, 0)

  if (omitted > 0) {
    lines.push('')
    lines.push(`…（已省略 ${omitted} 个节点：可传 nodeId 只看某个画板，或降低 maxDepth）`)
  }

  lines.push('')
  lines.push(
    `统计：${stats.nodes || 0} 个节点 / 文本 ${stats.textNodes || 0} / 实例 ${stats.instanceNodes || 0} / 图片 ${stats.images || 0}` +
      (stats.hidden ? ` / 隐藏 ${stats.hidden}（已跳过）` : ''),
  )

  const tokens = formatTokens(snapshot.tokens)
  if (tokens.length) {
    lines.push('')
    lines.push(...tokens)
  }
  return lines.join('\n')
}

function formatTokens(tokens) {
  if (!tokens) return []
  const lines = []
  const push = (label, list, limit = 24) => {
    const values = Array.isArray(list) ? list.filter((item) => item !== undefined && item !== null && item !== '') : []
    if (!values.length) return
    const shown = values.slice(0, limit)
    lines.push(`${label}：${shown.join('、')}${values.length > limit ? ` …共 ${values.length} 项` : ''}`)
  }
  push('色彩', tokens.colors)
  push('字号', tokens.fontSizes)
  push('字体', tokens.fontFamilies)
  push('圆角', tokens.radii)
  push('间距', tokens.spacings)
  return lines
}

export function describeNode(node, maxText = 60) {
  const type = TYPE_LABEL[node.type] || node.type || '?'
  const name = node.name ? String(node.name).replace(/\s+/g, ' ') : '(未命名)'
  const parts = [`[${type}] ${name}`]
  const rect = node.rect || {}
  parts.push(`${round(rect.width)}×${round(rect.height)}(x${round(rect.x)},y${round(rect.y)})`)

  if (node.visible === false) parts.push('隐藏')
  if (node.locked) parts.push('锁定')
  if (typeof node.opacity === 'number' && node.opacity < 1) parts.push(`不透明度${node.opacity}`)
  if (typeof node.rotation === 'number' && node.rotation) parts.push(`旋转${node.rotation}°`)

  if (node.layout && node.layout.mode) {
    const layout = node.layout
    const pad = layout.padding || {}
    const padText = formatPadding(pad)
    const bits = [`${layout.mode === 'HORIZONTAL' ? '横排' : '竖排'}`]
    if (padText) bits.push(padText)
    if (typeof layout.itemSpacing === 'number' && layout.itemSpacing) bits.push(`间距${layout.itemSpacing}`)
    if (layout.primaryAxisAlignItems) bits.push(`主轴${layout.primaryAxisAlignItems}`)
    if (layout.counterAxisAlignItems) bits.push(`交叉轴${layout.counterAxisAlignItems}`)
    parts.push(`自动布局(${bits.join(' ')})`)
  }

  const fill = describeFill(node.fills)
  if (fill) parts.push(`填充${fill}`)
  const stroke = describeStroke(node)
  if (stroke) parts.push(stroke)
  if (typeof node.cornerRadius === 'number' && node.cornerRadius > 0) parts.push(`圆角${node.cornerRadius}`)
  else if (node.cornerRadii) parts.push(`圆角[${['topLeft', 'topRight', 'bottomRight', 'bottomLeft'].map((corner) => node.cornerRadii[corner] ?? 0).join('/')}]`)

  const shadow = describeEffects(node.effects)
  if (shadow) parts.push(shadow)

  if (node.text) {
    const text = node.text
    const pieces = []
    if (typeof text.characters === 'string') {
      pieces.push(`「${shorten(text.characters, maxText)}」`)
    }
    if (text.fontSize) pieces.push(`${text.fontSize}px`)
    if (text.fontName) {
      pieces.push(text.fontName.style ? `${text.fontName.family}/${text.fontName.style}` : text.fontName.family)
    }
    if (text.mixedFonts) pieces.push('字体混合')
    const lineHeight = text.lineHeight
    if (lineHeight && lineHeight.value) pieces.push(`行高${lineHeight.value}${lineHeight.unit === 'PERCENT' ? '%' : ''}`)
    if (text.textAlignHorizontal) pieces.push(`对齐${text.textAlignHorizontal}`)
    const textColor = describeTextColor(node.fills)
    if (textColor) pieces.push(`色${textColor}`)
    if (text.charactersTruncated) pieces.push('文本已截断')
    if (pieces.length) parts.push(pieces.join(' '))
  }

  if (node.isInstance && node.mainComponent) {
    parts.push(`实例←${node.mainComponent.name || node.mainComponent.id}`)
  }
  if (node.childrenTruncated) parts.push(`子层${node.childCount ?? '?'}个(截断)`)
  return parts.join('  ')
}

function formatPadding(pad) {
  const values = [pad.top || 0, pad.right || 0, pad.bottom || 0, pad.left || 0]
  if (values.every((value) => !value)) return ''
  if (values.every((value) => value === values[0])) return `内边距${values[0]}`
  return `内边距[${values.join('/')}]`
}

function describeFill(fills) {
  if (!Array.isArray(fills) || !fills.length) return ''
  const visible = fills.filter((paint) => paint && paint.visible !== false)
  if (!visible.length) return '无(隐藏)'
  return visible
    .map((paint) => {
      if (paint.type === 'SOLID') return paint.color || 'SOLID'
      if (paint.type === 'IMAGE') return '图片'
      if (typeof paint.type === 'string' && paint.type.indexOf('GRADIENT') === 0) {
        return `${paint.type.replace('GRADIENT_', '渐变')}[${(paint.gradientStops || []).map((stop) => stop.color).join('→')}]`
      }
      return paint.type
    })
    .join(' + ')
}

function describeTextColor(fills) {
  if (!Array.isArray(fills)) return ''
  const solid = fills.find((paint) => paint && paint.visible !== false && paint.type === 'SOLID' && paint.color)
  return solid ? solid.color : ''
}

function describeStroke(node) {
  const strokes = node.strokes
  if (!Array.isArray(strokes) || !strokes.length) return ''
  const colors = strokes
    .filter((paint) => paint && paint.visible !== false)
    .map((paint) => paint.color || paint.type)
  if (!colors.length) return ''
  return `描边${node.strokeWeight ?? 1} ${colors.join('/')}${node.strokeAlign ? `(${node.strokeAlign})` : ''}`
}

function describeEffects(effects) {
  if (!Array.isArray(effects) || !effects.length) return ''
  const visible = effects.filter((effect) => effect && effect.visible !== false)
  if (!visible.length) return ''
  const labels = visible.map((effect) => {
    if (effect.type === 'DROP_SHADOW' || effect.type === 'INNER_SHADOW') {
      const offset = effect.offset || {}
      return `${effect.type === 'DROP_SHADOW' ? '外阴影' : '内阴影'}(x${round(offset.x)},y${round(offset.y)} 模糊${round(effect.radius)} ${effect.rgba || effect.color || ''})`.trim()
    }
    if (effect.type === 'LAYER_BLUR') return `模糊${round(effect.radius)}`
    if (effect.type === 'BACKGROUND_BLUR') return `背景模糊${round(effect.radius)}`
    return effect.type
  })
  return labels.join(' ')
}

export function renderFramesMarkdown(result, options = {}) {
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : 100
  const frames = Array.isArray(result?.frames) ? result.frames : []
  const lines = [`当前页面：${result?.page?.name || '(未命名)'}（${frames.length} 个顶层图层）`]
  lines.push('')
  if (!frames.length) {
    lines.push('页面里还没有顶层图层。')
    return lines.join('\n')
  }
  frames.slice(0, limit).forEach((frame, index) => {
    const parts = [
      `${index + 1}. [${TYPE_LABEL[frame.type] || frame.type}] ${frame.name || '(未命名)'}`,
      `${round(frame.width)}×${round(frame.height)}(x${round(frame.x)},y${round(frame.y)})`,
    ]
    if (frame.selected) parts.push('已选中')
    if (frame.visible === false) parts.push('隐藏')
    parts.push(`id=${frame.id}`)
    lines.push(parts.join('  '))
  })
  if (frames.length > limit) lines.push(`…（还有 ${frames.length - limit} 个，未列出）`)
  return lines.join('\n')
}

export function shorten(value, max) {
  const text = String(value).replace(/\r?\n/g, '⏎')
  return text.length > max ? `${text.slice(0, max)}…` : text
}

function round(value) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 100) / 100 : 0
}
