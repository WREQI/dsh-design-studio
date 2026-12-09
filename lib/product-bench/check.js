import { screensOf } from './schema.js'
import { loadBindings, resolveBindings } from './bindings.js'
import { loadProtect, assertWritable } from './protect.js'
import { loadBench } from './loader.js'
import { loadPlanning } from '../product-planning/index.js'
import { loadScreenAliases, resolveCanvasToSliceScreen, isKnownSliceScreen } from './screen-resolve.js'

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
  const gen = checkForGeneration(bench, intent, extra)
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
