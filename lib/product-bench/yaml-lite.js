/**
 * 极小 YAML 子集：顶层映射、标量、字符串列表。不引入 js-yaml。
 * 认：key: value、key: 后接缩进 - item、# 注释、引号字符串、true/false/null、数字。
 */

function unquote(s) {
  const t = String(s ?? '').trim()
  if (!t) return ''
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    const q = t[0]
    let inner = t.slice(1, -1)
    if (q === '"') inner = inner.replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\')
    else inner = inner.replace(/\\'/g, "'")
    return inner
  }
  if (t === 'true') return true
  if (t === 'false') return false
  if (t === 'null' || t === '~') return null
  if (/^-?\d+$/.test(t)) return Number(t)
  if (/^-?\d+\.\d+$/.test(t)) return Number(t)
  return t.replace(/\s+#.*$/, '').trim()
}

function stripComment(s) {
  let inS = false, inD = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === "'" && !inD) inS = !inS
    else if (c === '"' && !inS) inD = !inD
    else if (c === '#' && !inS && !inD && (i === 0 || /\s/.test(s[i - 1]))) return s.slice(0, i).trimEnd()
  }
  return s
}

export function parseYaml(text) {
  const lines = String(text ?? '').replace(/^﻿/, '').split(/\r?\n/)
  const out = {}
  let i = 0
  const fail = (m) => { throw new Error(m) }
  while (i < lines.length) {
    const raw = lines[i]
    const trimmed = raw.trim()
    if (!trimmed || trimmed.startsWith('#')) { i++; continue }
    if (/^\s/.test(raw)) fail(`YAML 缩进不在列表里：第 ${i + 1} 行`)
    const m = /^([A-Za-z_][\w.-]*)\s*:\s*(.*)$/.exec(raw)
    if (!m) fail(`YAML 认不出：第 ${i + 1} 行`)
    const key = m[1]
    const rest = stripComment(m[2])
    if (rest === '[]') {
      out[key] = []
      i++
      continue
    }
    if (rest === '') {
      i++
      const items = []
      while (i < lines.length) {
        const L = lines[i]
        const t = L.trim()
        if (!t || t.startsWith('#')) { i++; continue }
        if (!/^\s/.test(L)) break
        const li = /^\s+-\s+(.*)$/.exec(L)
        if (!li) fail(`YAML 列表项不对：第 ${i + 1} 行`)
        items.push(unquote(stripComment(li[1])))
        i++
      }
      out[key] = items
      continue
    }
    out[key] = unquote(rest)
    i++
  }
  return out
}

function dumpScalar(v) {
  if (v === null || v === undefined) return 'null'
  if (typeof v === 'boolean' || typeof v === 'number') return String(v)
  const s = String(v)
  if (s === '' || /[:#\n]|^\s|\s$|^true$|^false$|^null$|^~/.test(s) || /^-?\d/.test(s)) {
    return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`
  }
  return s
}

export function stringifyYaml(obj) {
  const lines = []
  for (const [k, v] of Object.entries(obj || {})) {
    if (v === undefined) continue
    if (Array.isArray(v)) {
      if (!v.length) { lines.push(`${k}: []`); continue }
      lines.push(`${k}:`)
      for (const item of v) lines.push(`  - ${dumpScalar(item)}`)
    } else {
      lines.push(`${k}: ${dumpScalar(v)}`)
    }
  }
  return lines.join('\n') + (lines.length ? '\n' : '')
}
