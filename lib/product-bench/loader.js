import fs from 'node:fs'
import path from 'node:path'
import { parseYaml } from './yaml-lite.js'
import { validateSlice } from './schema.js'

const SLICE_DIR = path.join('design', 'slices')
const KINDS_DIR = ['product', 'business', 'tech']

export function findBenchRoot(start) {
  if (!start) return ''
  let cur = path.resolve(start)
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(cur, SLICE_DIR))) return cur
    if (path.basename(cur) === 'design' && fs.existsSync(path.join(cur, 'slices'))) return path.dirname(cur)
    const parent = path.dirname(cur)
    if (parent === cur) break
    cur = parent
  }
  return ''
}

function walkYaml(dir, acc = []) {
  let names = []
  try { names = fs.readdirSync(dir) } catch { return acc }
  for (const n of names) {
    if (n.startsWith('.')) continue
    const p = path.join(dir, n)
    let st
    try { st = fs.statSync(p) } catch { continue }
    if (st.isDirectory()) walkYaml(p, acc)
    else if (/\.ya?ml$/i.test(n)) acc.push(p)
  }
  return acc
}

/**
 * 读项目里的切片包。root 是产品仓库根（含 design/slices）。
 * @returns {{ ok, root, slices, errors, files }}
 */
export function loadSlices(root) {
  const errors = []
  const slices = []
  const files = []
  if (!root) return { ok: false, root: '', slices, errors: ['没有产品根目录'], files }
  const base = path.join(root, SLICE_DIR)
  if (!fs.existsSync(base)) return { ok: false, root, slices, errors: [`没有 ${SLICE_DIR}`], files }
  const paths = walkYaml(base)
  const seen = new Map()
  for (const file of paths) {
    files.push(path.relative(root, file).split(path.sep).join('/'))
    let raw
    try {
      raw = parseYaml(fs.readFileSync(file, 'utf8'))
    } catch (e) {
      errors.push(`${files.at(-1)}：${e.message}`)
      continue
    }
    const rel = files.at(-1)
    const v = validateSlice(raw, rel)
    if (!v.ok) { errors.push(...v.errors); continue }
    const prev = seen.get(v.slice.id)
    if (prev) { errors.push(`${rel}：id ${v.slice.id} 与 ${prev} 重复`); continue }
    seen.set(v.slice.id, rel)
    const folder = KINDS_DIR.find((k) => rel.includes(`/slices/${k}/`))
    if (folder && folder !== v.slice.kind) errors.push(`${rel}：kind=${v.slice.kind} 但放在 slices/${folder}/`)
    slices.push(v.slice)
  }
  return { ok: !errors.length, root, slices, errors, files }
}

export function loadBench(start) {
  const root = findBenchRoot(start)
  if (!root) return { ok: false, root: '', slices: [], errors: ['未找到 design/slices'], files: [], bindings: {}, protect: null }
  const pack = loadSlices(root)
  return pack
}
