import fs from 'node:fs'
import path from 'node:path'

const ALIASES_REL = path.join('design', 'screen-aliases.json')

export function normalizeCanvasScreenKey(key) {
  return String(key || '').trim().replace(/\.html?$/i, '')
}

export function loadScreenAliases(root) {
  if (!root) return {}
  const file = path.join(root, ALIASES_REL)
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const out = {}
    for (const [k, v] of Object.entries(raw)) {
      const nk = normalizeCanvasScreenKey(k)
      const nv = String(v == null ? '' : v).trim()
      if (nk && nv) out[nk] = nv
    }
    return out
  } catch {
    return {}
  }
}

/**
 * 画布页键 → 切片里的 screen 字段（引擎通用，不写死产品名）。
 */
export function resolveCanvasToSliceScreen(canvasKey, knownScreens, aliases = {}) {
  const normalized = normalizeCanvasScreenKey(canvasKey)
  if (!normalized) return ''
  const known = knownScreens instanceof Set ? knownScreens : new Set(knownScreens || [])
  if (known.has(normalized)) return normalized
  const aliasTarget = aliases[normalized]
  if (aliasTarget && known.has(aliasTarget)) return aliasTarget
  if (normalized.startsWith('screen-')) {
    const stripped = normalized.slice('screen-'.length)
    if (known.has(stripped)) return stripped
  }
  return aliasTarget || normalized
}

export function isKnownSliceScreen(canvasKey, knownScreens, aliases = {}) {
  const known = knownScreens instanceof Set ? knownScreens : new Set(knownScreens || [])
  return known.has(resolveCanvasToSliceScreen(canvasKey, known, aliases))
}