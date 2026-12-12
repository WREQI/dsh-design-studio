import fs from 'node:fs'
import { resolveInRoot } from '../serve.js'
import { loadBench } from './loader.js'
import { loadBindings } from './bindings.js'
import { loadProtect } from './protect.js'
import { loadScreenAliases } from './screen-resolve.js'
import { benchCheckResponse } from './check.js'
import { boardOf, boardSummary } from './board.js'
import { openSlice } from './open-slice.js'

const MAX_SCREEN_BYTES = 512 * 1024

function currentCanvas(tracker, session, key) {
  const empty = { unreadableCanvasKeys: [key] }
  try {
    const st = tracker.stateOf(session)
    if (st?.target?.kind !== 'file' || !st.screens?.includes(key)) return empty
    if (!/^[^\\]+\.html?$/i.test(key) || key.split('/').some(p => !p || p === '.' || p === '..')) return empty
    const hit = resolveInRoot(st.target.root, '/' + key.split('/').map(encodeURIComponent).join('/'))
    if (!hit?.real) return empty
    const file = fs.statSync(hit.real)
    if (!file.isFile() || file.size > MAX_SCREEN_BYTES) return empty
    return { canvasSources: [{ key, html: fs.readFileSync(hit.real, 'utf8') }] }
  } catch {
    return empty
  }
}

function json(res, code, body) {
  const buf = Buffer.from(JSON.stringify(body))
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': buf.length, 'Cache-Control': 'no-store' })
  res.end(buf)
}

function startOf(tracker, session) {
  if (!tracker || !session) return ''
  try {
    const t = tracker.stateOf(session).target
    if (t && t.kind === 'file' && t.root) return t.root
  } catch { /* */ }
  try { return tracker.cwdOf(session) || '' } catch { return '' }
}

export function benchNotice(start, lang = 'zh') {
  const bench = loadBench(start)
  if (!bench.root || !bench.slices.length) return null
  const board = boardOf(bench.slices)
  const text = boardSummary(board, lang)
  return { text, summary: lang === 'en' ? 'Product board' : '产品看板', board }
}

/**
 * GET  ?session=&binding=&id=  → 看板 / 打开切片
 * POST { session, screens, bindings, files, actions } → 四条检查
 */
export function productBenchRoute({ admit, tracker, readBody }) {
  return async function benchRoute(req, res) {
    if (!admit(req, res)) return
    const url = new URL(req.url, 'http://x')
    const session = url.searchParams.get('session') || ''
    const start = startOf(tracker, session)
    if (req.method === 'GET') {
      const binding = (url.searchParams.get('binding') || '').trim()
      const id = (url.searchParams.get('id') || '').trim()
      if (binding || id) {
        const opened = openSlice(start, { binding, id })
        return json(res, 200, opened)
      }
      const bench = loadBench(start)
      const b = loadBindings(bench.root)
      const p = loadProtect(bench.root)
      const board = boardOf(bench.slices)
      return json(res, 200, {
        ok: !!bench.root,
        root: bench.root,
        errors: bench.errors || [],
        slices: bench.slices,
        bindings: b.map,
        protect: p.patterns,
        screenAliases: loadScreenAliases(bench.root),
        board,
        summary: boardSummary(board),
      })
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    const checkSession = String(body.session || session || '')
    const from = startOf(tracker, checkSession) || start
    const bench = loadBench(from)
    const intent = {
      screens: body.screens || body.screen,
      bindings: body.bindings || body.binding,
      files: body.files || body.file,
      actions: body.actions || body.action || body.edges,
    }
    let canvas
    if (body.inspectCurrentCanvas === true) {
      const keys = [].concat(intent.screens ?? [])
      const key = keys.length === 1 && typeof keys[0] === 'string' ? keys[0].trim() : ''
      canvas = key ? currentCanvas(tracker, checkSession, key) : null
    }
    const r = benchCheckResponse(bench, intent, canvas || undefined)
    if (canvas === null) {
      r.reviews.push({ code: 'canvas-scope', message: '当前画布检查需要指定唯一一屏，未读取设计 HTML，请复核。' })
      if (r.status === 'pass') {
        r.status = r.generation.status = 'review'
        r.statusLabel = r.generation.statusLabel = '待复核'
        r.ok = r.writable = r.generation.ok = r.generation.writable = false
      }
    }
    json(res, 200, { ...r, root: bench.root, board: boardOf(bench.slices) })
  }
}
