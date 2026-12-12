import { screensOf } from './schema.js'
import { loadBindings, resolveBindings } from './bindings.js'
import { loadProtect, assertWritable } from './protect.js'
import { loadBench } from './loader.js'
import { loadPlanning } from '../product-planning/index.js'
import { loadScreenAliases, resolveCanvasToSliceScreen, isKnownSliceScreen } from './screen-resolve.js'
import { decodeEntities, tokenize } from '../gallery/html.js'

const checkoutLabelRules = [
  ['checkout', /^(?:(?:(?:proceed|continue|go) to |start )?(?:secure )?check[ -]?out(?: now)?|(?:去|前往|开始|继续|立即|安全)?(?:结算|结账|結算|結帳))$/iu],
  ['place-order', /^(?:(?:place|submit|confirm|complete) (?:the |your )?order(?: now)?|(?:提交|确认|確認|完成)订单|(?:提交|确认|確認|完成)訂單|(?:立即)?下[单單])$/iu],
  ['pay', /^(?:pay now|(?:proceed|continue) to payment|(?:去|立即|确认|確認|继续|繼續)?(?:支付|付款)(?:\s*下[单單])?|(?:立即)?下[单單](?:并|並)?(?:支付|付款))$/iu],
]
const voidTags = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '))
const ignoredTags = new Set('head script style template noscript textarea select title iframe xmp noembed noframes plaintext svg math'.split(' '))

function checkoutControl(tag, attrs) {
  const role = attrs.get('role')?.trim().toLowerCase().split(/\s+/)[0]
  const type = attrs.get('type')?.trim().toLowerCase()
  if (tag === 'input') return ['submit', 'button'].includes(type)
  if (tag === 'button') return type !== 'reset'
  return role === 'button' || (tag === 'a' && Boolean(attrs.get('href')?.trim()))
}

/**
 * Static evidence from one supplied screen: { detected, evidence: [{ rule, tag, source, label, offset }] }.
 * Offset is the zero-based UTF-16 index of the opening tag. IDREF labels use
 * static text/attributes only, not a browser's full accessible-name algorithm.
 */
export function detectCheckoutCTA(html) {
  const evidence = []
  if (typeof html !== 'string' || !html) return { detected: false, evidence }
  const stack = []
  const candidates = []
  const ids = new Map()
  const labelChunks = []
  const collectLabelText = html.toLowerCase().includes('aria-labelledby')
  const addLabelChunk = (frame, text) => {
    if (collectLabelText && !frame?.skipLabel && text) labelChunks.push({ text, hidden: !!frame?.ignored })
  }
  for (const token of tokenize(html)) {
    const parent = stack[stack.length - 1]
    if (token.type === 'text' && !token.raw) {
      const text = decodeEntities(token.text).text
      if (!parent?.ignored && parent?.control) parent.control.text.push(text)
      addLabelChunk(parent, text)
    }
    if (token.type === 'endtag' && !token.tag.eof) {
      const i = stack.findLastIndex(frame => frame.tag === token.tag.name)
      if (i >= 0) {
        for (let j = i; j < stack.length; j++) {
          if (stack[j].label) stack[j].label.end = labelChunks.length
        }
        stack.length = i
      }
    }
    if (token.type !== 'tag' || token.tag.eof) continue
    const { name: tag, attrs: attributes, selfClosing } = token.tag
    const attrs = new Map(attributes.filter(a => !a.dup).map(a => [a.name, a.value]))
    const flag = key => attrs.get(key)?.trim().toLowerCase() === 'true'
    const foreign = parent?.foreign || tag === 'svg' || tag === 'math'
    const skipLabel = parent?.skipLabel || ignoredTags.has(tag) || attrs.has('inert')
    const ignored = parent?.ignored || skipLabel || attrs.has('hidden') || flag('aria-hidden') ||
      /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse))\s*(?:!important\s*)?(?:;|$)/i.test(attrs.get('style') || '')
    const disabled = parent?.disabled || flag('aria-disabled') || (['button', 'input', 'fieldset'].includes(tag) && attrs.has('disabled'))
    let control = parent?.control
    if (!ignored && checkoutControl(tag, attrs)) {
      // Don't let the label of a nested control become evidence for its parent.
      control = disabled ? null : { tag, attrs, text: [], offset: token.start }
      if (control) candidates.push(control)
    }
    if (tag === 'br' && !ignored && control) control.text.push(' ')
    if (tag === 'br') addLabelChunk({ ignored, skipLabel }, ' ')
    let label
    const id = attrs.get('id')
    if (collectLabelText && !skipLabel && id && !ids.has(id)) {
      label = { start: labelChunks.length, hidden: ignored, explicit: attrs.get('aria-label') || (tag === 'input' ? attrs.get('value') : '') }
      ids.set(id, label)
    }
    if (!voidTags.has(tag) && !(foreign && selfClosing)) stack.push({ tag, control, ignored, disabled, foreign, skipLabel, label })
    else if (label) label.end = labelChunks.length
  }
  const fromId = id => {
    const ref = ids.get(id)
    if (!ref) return undefined
    if (ref.value !== undefined) return ref.value
    if (ref.explicit?.trim()) return (ref.value = ref.explicit)
    const end = ref.end ?? labelChunks.length
    if (end - ref.start > 128) return (ref.value = null)
    let text = ''
    for (let i = ref.start; i < end; i++) {
      const chunk = labelChunks[i]
      if (ref.hidden || !chunk.hidden) text += chunk.text
      if (text.length > 256) return (ref.value = null)
    }
    return (ref.value = text.trim())
  }
  for (const { tag, attrs, text, offset } of candidates) {
    const ariaLabel = attrs.get('aria-label')?.trim()
    const refs = (attrs.get('aria-labelledby') || '').trim()
    const labels = refs ? [...new Set(refs.split(/\s+/u))].map(fromId).filter(value => value !== undefined) : []
    if (labels.includes(null)) continue
    const source = labels.length ? 'aria-labelledby' : ariaLabel ? 'aria-label' : tag === 'input' ? 'value' : 'text'
    const label = (labels.length ? labels.join(' ') : ariaLabel || (tag === 'input' ? attrs.get('value') || '' : text.join(''))).replace(/\s+/gu, ' ').trim()
    // Ignore CTA decorations (e.g. a trailing arrow or cart item count), not arbitrary suffix prose.
    const action = label.normalize('NFKC').replace(/[\s.!。→›»]+$/u, '').replace(/\s*\(\s*\d+\s*(?:items?|件)?\s*\)$/iu, '').trim()
    const match = checkoutLabelRules.find(([, pattern]) => pattern.test(action))
    if (match) evidence.push({ rule: match[0], tag, source, label, offset })
  }
  return { detected: evidence.length > 0, evidence }
}

/**
 * 约束层 depends 必须无环。导航跳转可以成环，不走这里。
 */
export function constraintCycle(slices) {
  const byId = new Map((slices || []).map((s) => [s.id, s]))
  const visiting = new Set()
  const seen = new Set()
  const stack = []
  const hit = []
  const visit = (id) => {
    if (seen.has(id) || hit.length) return
    if (visiting.has(id)) {
      const i = stack.indexOf(id)
      hit.push(...stack.slice(i), id)
      return
    }
    visiting.add(id)
    stack.push(id)
    const s = byId.get(id)
    for (const d of (s && s.depends) || []) if (byId.has(d)) visit(d)
    stack.pop()
    visiting.delete(id)
    seen.add(id)
  }
  for (const s of slices || []) visit(s.id)
  return hit.length ? hit : null
}

function fail(code, message, extra = {}) {
  return { code, message, ...extra }
}

/**
 * 开工前四条检查。
 * intent: { screens, bindings, files, actions }
 * actions 对切片 forbid[] 做子串 / 全等匹配（禁边）。
 */
export function checkIntent(bench, intent = {}, extra = {}) {
  const failures = []
  const slices = (bench && bench.slices) || []
  if (!bench || !bench.root) {
    return { status: 'blocked', ok: false, failures: [fail('no-bench', '未找到产品规则图（design/slices）。先入图再改。')], reviews: [] }
  }
  if (bench.errors && bench.errors.length) {
    for (const e of bench.errors) failures.push(fail('pack', e))
  }
  const cycle = constraintCycle(slices)
  if (cycle) failures.push(fail('cycle', `约束层成环：${cycle.join(' → ')}。导航可以成环，depends 不行。`))

  const wantScreens = [].concat(intent.screen || [], intent.screens || []).map((s) => String(s).trim()).filter(Boolean)
  const knownScreens = screensOf(slices)
  const screenAliases = extra.screenAliases !== undefined ? extra.screenAliases : loadScreenAliases(bench.root)
  const resolvedSliceScreens = new Set()
  for (const sc of wantScreens) {
    if (!isKnownSliceScreen(sc, knownScreens, screenAliases)) {
      failures.push(fail('no-screen', `屏「${sc}」未入图。先补切片再画这一屏。`, { screen: sc }))
      continue
    }
    resolvedSliceScreens.add(resolveCanvasToSliceScreen(sc, knownScreens, screenAliases))
  }

  const loadedBindings = extra.bindings ? { map: extra.bindings, errors: [] } : loadBindings(bench.root)
  for (const error of loadedBindings.errors) failures.push(fail('bindings', error))
  const wantBinds = [].concat(intent.binding || [], intent.bindings || []).map((s) => String(s).trim()).filter(Boolean)
  for (const b of wantBinds) {
    const related = resolveBindings(loadedBindings.map, slices, b)
    if (!related.length) failures.push(fail('unbound', `绑定「${b}」未入图。新按钮 / 跳转必须落到已有边上。`, { binding: b }))
    for (const slice of related) if (slice.missing) failures.push(fail('unbound', `绑定「${b}」指向切片 ${slice.id}，但切片不存在。`, { binding: b, id: slice.id }))
  }

  const files = [].concat(intent.file || [], intent.files || []).map((s) => String(s).trim()).filter(Boolean)
  if (files.length) {
    const gate = assertWritable(bench.root, files, extra.protect || loadProtect(bench.root))
    for (const f of gate.failures) failures.push(fail('protected', f.message, { file: f.file, pattern: f.pattern }))
  }

  const actions = [].concat(intent.action || [], intent.actions || [], intent.edges || []).map((s) => String(s).trim()).filter(Boolean)
  const forbids = []
  for (const s of slices) for (const f of s.forbid || []) forbids.push({ id: s.id, text: f })
  for (const a of actions) {
    const hit = forbids.find((f) => f.text === a || a.includes(f.text) || f.text.includes(a))
    if (hit) failures.push(fail('forbidden', `踩到禁边「${hit.text}」（切片 ${hit.id}）。`, { action: a, slice: hit.id }))
  }

  const reviews = []
  // A CTA is evidence of an offered action, not proof that a payment executes.
  // Only an explicit checkout prohibition in the product rules activates this review.
  const checkoutForbids = forbids.filter(f => /(?:做|建|上[线線]|引入|提供|支持|允许|允許|添加|新增|开放|開放|不[做准]|禁止|不得|禁用|无|無)\s*(?:站内|站內|在线|在線)?\s*(?:收[银銀]台|支[付付]|结[账算]|結[帳算]|直接下[单單])|\b(?:no|disable|forbid|prohibit|do not (?:add|offer|enable))\s+(?:(?:online|on-site|in-app)\s+)?(?:check[ -]?out|payments?|ordering)\b/iu.test(f.text))
  if (checkoutForbids.length) {
    for (const { key, html } of extra.canvasSources || []) {
      const { evidence } = detectCheckoutCTA(html)
      const hit = evidence[0]
      if (!hit) continue
      for (const rule of checkoutForbids) reviews.push(fail('checkout-cta', `屏「${key}」有结算或付款入口「${hit.label.slice(0, 100)}」，请核对禁边「${rule.text}」（切片 ${rule.id}）。`, { screen: key, slice: rule.id }))
    }
  }
  for (const key of extra.unreadableCanvasKeys || []) reviews.push(fail('canvas-unreadable', `未能读取屏「${key}」的设计 HTML，请复核。`, { screen: key }))
  try {
    const planning = loadPlanning(bench.root)
    const relatedIds = new Set(wantBinds.flatMap(b => resolveBindings(loadedBindings.map, slices, b).map(s => s.id)))
    for (const s of slices) if (s.screen && resolvedSliceScreens.has(s.screen)) relatedIds.add(s.id)
    const relatedRequirements = planning.requirements.filter(r => r.sliceIds.some(id => relatedIds.has(id)))
    const relatedRequirementIds = new Set(relatedRequirements.map(r => r.id))
    for (const issue of planning.issues) {
      if (!relatedRequirementIds.has(issue.id)) continue
      reviews.push({ ...issue, message: `规划需复核：${issue.code}${issue.path ? `（${issue.path}）` : ''}${issue.id ? `（${issue.id}）` : ''}` })
    }
    for (const r of relatedRequirements) {
      if (r.classification === 'deferred') {
        reviews.push(fail('deferred_requirement', `关联要求「${r.id}」属于后续阶段，须确认阶段边界。`, { id: r.id, path: r.source.path }))
      }
    }
    for (const issue of planning.issues) {
      if (['root_missing', 'manifest_missing', 'manifest_invalid'].includes(issue.code)) reviews.push(fail(issue.code, `规划登记不可用（${issue.code}），无法判断关联范围，须复核。`))
    }
  } catch (error) {
    reviews.push(fail('planning_unavailable', `规划读取失败，须复核：${error.message}`))
  }
  const status = failures.length ? 'blocked' : reviews.length ? 'review' : 'pass'
  return { status, ok: status === 'pass', failures, reviews }
}

export function checkFrom(start, intent) {
  const bench = loadBench(start)
  return { bench, ...checkIntent(bench, intent) }
}

export function benchStatusLabel(status) {
  if (status === 'pass') return '检查通过'
  if (status === 'review') return '待复核'
  return '阻断'
}

/** 隔离生成对接：status 为 block / review / pass；仅 pass 时可写。 */
export function checkForGeneration(bench, intent = {}, extra = {}) {
  const r = checkIntent(bench, intent, extra)
  const status = r.status === 'blocked' ? 'block' : r.status
  return { ...r, status, writable: status === 'pass' }
}

/** POST /bench 与 UI：三态、failures/reviews、中文标签；writable 仅 pass（生成写盘闸）。 */
export function benchCheckResponse(bench, intent = {}, extra = {}) {
  const r = checkIntent(bench, intent, extra)
  const gen = { status: r.status === 'blocked' ? 'block' : r.status, ok: r.ok, writable: r.ok }
  return {
    status: r.status,
    ok: r.ok,
    failures: r.failures,
    reviews: r.reviews,
    statusLabel: benchStatusLabel(r.status),
    writable: gen.writable,
    generation: {
      status: gen.status,
      ok: gen.ok,
      writable: gen.writable,
      statusLabel: benchStatusLabel(gen.status),
    },
  }
}
