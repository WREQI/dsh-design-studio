import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { loadBench } from './loader.js'
import { loadBindings, resolveBindings } from './bindings.js'

export function sliceHistory(root, rel, n = 8) {
  if (!root || !rel) return []
  try {
    const out = execFileSync(
      'git',
      ['-C', root, 'log', `-n`, String(n), '--pretty=format:%h\t%ad\t%s', '--date=short', '--', rel],
      { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] },
    )
    if (!out.trim()) return []
    return out.trim().split('\n').map((line) => {
      const [hash, date, ...rest] = line.split('\t')
      return { hash, date, subject: rest.join('\t') }
    })
  } catch {
    return []
  }
}

function readRaw(root, file) {
  if (!root || !file) return ''
  try { return fs.readFileSync(path.join(root, file), 'utf8') } catch { return '' }
}

/**
 * 按绑定名或切片 id 打开切片 + git 历史。
 * 找不到 → { ok:false, reason:'未入图' }
 */
export function openSlice(start, { binding = '', id = '' } = {}) {
  const bench = loadBench(start)
  if (!bench.root) return { ok: false, reason: '未入图', message: '未找到 design/slices。', binding: binding || '', id: id || '' }
  const slices = bench.slices || []
  let slice = null
  let related = []
  let via = ''
  if (id) {
    slice = slices.find((s) => s.id === id) || null
    via = 'id'
  }
  if (!slice && binding) {
    const b = loadBindings(bench.root)
    related = resolveBindings(b.map, slices, binding)
    slice = related.find((r) => !r.missing) || null
    via = 'binding'
  }
  if (!slice) {
    return {
      ok: false,
      reason: '未入图',
      message: binding ? `绑定「${binding}」未入图。` : `切片「${id || '?'}」未入图。`,
      binding: binding || '',
      id: id || '',
      root: bench.root,
    }
  }
  const raw = readRaw(bench.root, slice.file)
  const history = sliceHistory(bench.root, slice.file)
  return {
    ok: true,
    reason: '',
    via,
    root: bench.root,
    slice,
    related,
    text: raw,
    path: slice.file,
    history,
    binding: binding || '',
  }
}
