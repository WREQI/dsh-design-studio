import fs from 'node:fs'
import path from 'node:path'

const FILE = path.join('design', 'protect.txt')
/** 没有清单时的保守默认：不写死产品名，只拦常见业务几何 / 机型目录 */
export const DEFAULT_PATTERNS = ['js/core/', 'js/robots/']

function norm(p) {
  return String(p || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/{2,}/g, '/')
}

export function parseProtectText(text) {
  const patterns = []
  for (const line of String(text || '').split(/\r?\n/)) {
    const s = line.trim()
    if (!s || s.startsWith('#')) continue
    patterns.push(norm(s))
  }
  return patterns
}

export function loadProtect(root) {
  if (!root) return { ok: false, patterns: DEFAULT_PATTERNS.slice(), source: 'default', missing: true, errors: ['没有产品根目录'] }
  const file = path.join(root, FILE)
  if (!fs.existsSync(file)) {
    return { ok: true, patterns: DEFAULT_PATTERNS.slice(), source: 'default', missing: true, errors: [] }
  }
  let text = ''
  try { text = fs.readFileSync(file, 'utf8') } catch (e) {
    return { ok: false, patterns: DEFAULT_PATTERNS.slice(), source: 'default', missing: false, errors: [`${FILE}：${e.message}`] }
  }
  const patterns = parseProtectText(text)
  if (!patterns.length) return { ok: true, patterns: DEFAULT_PATTERNS.slice(), source: 'default', missing: false, errors: [] }
  return { ok: true, patterns, source: 'file', missing: false, errors: [] }
}

function globToRe(pat) {
  const esc = (s) => s.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  if (pat.endsWith('/**')) {
    const pre = pat.slice(0, -3)
    return new RegExp(`^${esc(pre)}(?:/.*)?$`)
  }
  let body = ''
  for (let i = 0; i < pat.length; i++) {
    if (pat[i] === '*' && pat[i + 1] === '*') { body += '.*'; i++; continue }
    if (pat[i] === '*') { body += '[^/]*'; continue }
    body += esc(pat[i])
  }
  if (pat.endsWith('/')) return new RegExp(`^${body}.*$`)
  return new RegExp(`^${body}(?:/.*)?$`)
}

export function matchProtect(rel, patterns) {
  const n = norm(rel).replace(/^\/+/, '')
  if (!n) return null
  for (const p of patterns || []) {
    if (!p) continue
    try { if (globToRe(p).test(n)) return p } catch { /* 坏模式跳过 */ }
    if (n === p || n.startsWith(p.endsWith('/') ? p : p + '/')) return p
  }
  return null
}

export function isProtected(rel, patterns) {
  return !!matchProtect(rel, patterns)
}

function relOf(root, dest) {
  const a = path.resolve(root)
  const b = path.resolve(dest)
  const r = path.relative(a, b).split(path.sep).join('/')
  if (r === '..' || r.startsWith('../') || path.isAbsolute(r)) return ''
  return r
}

/**
 * 拦写入。files 是相对产品根的路径，或绝对路径。
 * @returns {{ ok, failures: { file, pattern, message }[] }}
 */
export function assertWritable(root, files, protect = null) {
  const p = protect || loadProtect(root)
  const failures = []
  const patterns = p.patterns || DEFAULT_PATTERNS
  if (!p.ok) failures.push({ file: '', pattern: '', message: `保护清单读取失败，不能安全检查写入：${(p.errors || []).join('；')}` })
  for (const f of files || []) {
    const rel = relOf(root, path.resolve(root, String(f)))
    if (!rel) {
      failures.push({ file: String(f), pattern: '', message: `路径不在产品目录内或不是文件：${f}，不能安全检查。` })
      continue
    }
    let current = path.resolve(root)
    const parts = rel.split('/')
    let symlink = false
    for (const part of parts) {
      current = path.join(current, part)
      try { if (fs.lstatSync(current).isSymbolicLink()) { symlink = true; break } } catch (e) {
        if (e.code !== 'ENOENT') { symlink = true; break }
      }
    }
    if (symlink) {
      failures.push({ file: rel, pattern: '', message: `路径 ${rel} 含符号链接或无法检查，不能安全写入。` })
      continue
    }
    const hit = matchProtect(rel, patterns)
    if (!hit) continue
    const why = p.missing
      ? `未找到 design/protect.txt，按保守默认拦住 ${rel}（匹配 ${hit}）：转代码不要覆盖业务文件。`
      : `保护清单拦住了 ${rel}（匹配 ${hit}）：转代码不要覆盖业务文件。`
    failures.push({ file: rel, pattern: hit, message: why })
  }
  return { ok: !failures.length, failures }
}

export function protectNotice(dest) {
  let cur = path.resolve(dest || '')
  let root = ''
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(cur, FILE)) || fs.existsSync(path.join(cur, 'design', 'slices'))) { root = cur; break }
    const parent = path.dirname(cur)
    if (parent === cur) break
    cur = parent
  }
  if (!root) return ''
  const p = loadProtect(root)
  const list = (p.patterns || []).slice(0, 12).join('、')
  if (p.missing) return `产品保护闸：没有 design/protect.txt，按保守默认不准覆盖 ${list}。改界面文件可以，改这些目录先停下来。`
  return `产品保护闸：不准覆盖 ${list}。先对要写的文件跑 check_product_bench。`
}

export function formatProtectHandoff(dest) {
  const note = protectNotice(dest)
  if (!note) return ''
  return `\n## 产品保护闸\n\n- ${note}\n- 覆盖前用 check_product_bench 的 files 把路径送进去；被拦住的文件不要写。\n`
}
