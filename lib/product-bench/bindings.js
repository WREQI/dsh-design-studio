import fs from 'node:fs'
import path from 'node:path'

const FILE = path.join('design', 'bindings.json')

/**
 * { "form.submit": "feat.services.submit" } 或 { "form.submit": { "id": "feat.…" } }
 */
export function loadBindings(root) {
  if (!root) return { ok: false, map: {}, errors: ['没有产品根目录'] }
  const file = path.join(root, FILE)
  if (!fs.existsSync(file)) return { ok: true, map: {}, errors: [], missing: true }
  let raw
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    return { ok: false, map: {}, errors: [`${FILE}：${e.message}`] }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, map: {}, errors: [`${FILE} 必须是对象`] }
  }
  const map = {}
  const errors = []
  for (const [k, v] of Object.entries(raw)) {
    const name = String(k).trim()
    if (!name) { errors.push(`${FILE}：空绑定名`); continue }
    const id = typeof v === 'string' ? v.trim() : (v && (v.id || v.slice) ? String(v.id || v.slice).trim() : '')
    if (!id) { errors.push(`${FILE}：${name} 没有切片 id`); continue }
    map[name] = id
  }
  return { ok: !errors.length, map, errors, missing: false }
}

export function resolveBinding(map, slices, name) {
  const n = String(name || '').trim()
  if (!n) return null
  const id = (map && map[n]) || (slices || []).find((s) => (s.bindings || []).includes(n))?.id || ''
  if (!id) return null
  return (slices || []).find((s) => s.id === id) || { id, missing: true }
}
