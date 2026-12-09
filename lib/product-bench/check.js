import { screensOf } from './schema.js'
import { loadBindings, resolveBindings } from './bindings.js'
import { loadProtect, assertWritable } from './protect.js'
import { loadBench } from './loader.js'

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
    return { ok: false, failures: [fail('no-bench', '未找到产品规则图（design/slices）。先入图再改。')] }
  }
  if (bench.errors && bench.errors.length) {
    for (const e of bench.errors) failures.push(fail('pack', e))
  }
  const cycle = constraintCycle(slices)
  if (cycle) failures.push(fail('cycle', `约束层成环：${cycle.join(' → ')}。导航可以成环，depends 不行。`))

  const wantScreens = [].concat(intent.screen || [], intent.screens || []).map((s) => String(s).trim()).filter(Boolean)
  const knownScreens = screensOf(slices)
  for (const sc of wantScreens) {
    if (!knownScreens.has(sc)) failures.push(fail('no-screen', `屏「${sc}」未入图。先补切片再画这一屏。`, { screen: sc }))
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

  return { ok: !failures.length, failures }
}

export function checkFrom(start, intent) {
  const bench = loadBench(start)
  return { bench, ...checkIntent(bench, intent) }
}
