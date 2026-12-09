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
    const values = Array.isArray(v) ? v : [v]
    const ids = values.map((item) => typeof item === 'string' ? item.trim() : (item && (item.id || item.slice) ? String(item.id || item.slice).trim() : ''))
    if (!ids.length || ids.some((id) => !id)) { errors.push(`${FILE}：${name} 没有切片 id`); continue }
    map[name] = Array.isArray(v) ? [...new Set(ids)] : ids[0]
  }
  return { ok: !errors.length, map, errors, missing: false }
}

export function resolveBindings(map, slices, name) {
  const n = String(name || '').trim()
  if (!n) return []
  const value = map && map[n]
  const explicit = value == null ? [] : Array.isArray(value) ? value : [value]
  const ids = [...new Set([...explicit, ...(slices || []).filter((s) => (s.bindings || []).includes(n)).map((s) => s.id)])]
  return ids.map((id) => (slices || []).find((s) => s.id === id) || { id, missing: true })
}

export function resolveBinding(map, slices, name) {
  return resolveBindings(map, slices, name)[0] || null
}
