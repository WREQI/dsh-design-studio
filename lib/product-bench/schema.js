/**
 * 产品切片契约。引擎通用：不写死任何产品名。
 * kind = product | business | tech
 */

export const KINDS = ['product', 'business', 'tech']
export const STATUSES = ['now', 'blocked', 'done']

const ID_RE = /^[a-z][a-z0-9.-]{0,80}$/

function asList(v) {
  if (v == null || v === '' || v === '[]') return []
  if (Array.isArray(v)) return v.map((x) => String(x == null ? '' : x).trim()).filter((x) => x && x !== '[]')
  return [String(v).trim()].filter((x) => x && x !== '[]')
}

function asStr(v) {
  if (v == null || v === false) return ''
  return String(v).trim()
}

/**
 * @returns {{ ok: boolean, errors: string[], slice: object | null }}
 */
export function validateSlice(raw, file = '') {
  const errors = []
  const at = file ? `${file}: ` : ''
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: [`${at}切片不是映射`], slice: null }
  }
  const id = asStr(raw.id)
  if (!ID_RE.test(id)) errors.push(`${at}id 必须是小写字母开头的短名（可含 . - 数字）`)
  const kind = asStr(raw.kind)
  if (!KINDS.includes(kind)) errors.push(`${at}kind 必须是 product / business / tech`)
  const title = asStr(raw.title)
  if (!title) errors.push(`${at}title 不能空`)
  const status = asStr(raw.status)
  if (status && !STATUSES.includes(status)) errors.push(`${at}status 只能是 now / blocked / done（或不写）`)
  const slice = {
    id,
    kind,
    title,
    screen: asStr(raw.screen),
    bindings: asList(raw.bindings),
    forbid: asList(raw.forbid),
    protect: asList(raw.protect),
    accept: asList(raw.accept),
    depends: asList(raw.depends),
    blocked_by: asList(raw.blocked_by),
    status,
    overturn: asStr(raw.overturn),
    file,
  }
  if (kind === 'tech' && !slice.overturn) {
    // 技术切片建议有推翻条件，但不强制失败——空着会进看板「卡在哪」提示
  }
  return { ok: !errors.length, errors, slice: errors.length ? null : slice }
}

export function screensOf(slices) {
  const s = new Set()
  for (const x of slices || []) if (x.screen) s.add(x.screen)
  return s
}

export function bindingIndex(slices, bindingsMap = {}) {
  const map = new Map()
  for (const [k, v] of Object.entries(bindingsMap || {})) {
    const name = String(k).trim()
    const first = Array.isArray(v) ? v[0] : v
    const id = typeof first === 'string' ? first : (first && first.slice) || (first && first.id) || ''
    if (name && id) map.set(name, String(id))
  }
  for (const x of slices || []) {
    for (const b of x.bindings || []) if (!map.has(b)) map.set(b, x.id)
  }
  return map
}
