import { loadBench } from './loader.js'
import { loadBindings } from './bindings.js'
import { loadProtect } from './protect.js'
import { loadScreenAliases } from './screen-resolve.js'
import { benchCheckResponse } from './check.js'
import { boardOf, boardSummary } from './board.js'
import { openSlice } from './open-slice.js'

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
    const from = startOf(tracker, String(body.session || session || '')) || start
    const bench = loadBench(from)
    const intent = {
      screens: body.screens || body.screen,
      bindings: body.bindings || body.binding,
      files: body.files || body.file,
      actions: body.actions || body.action || body.edges,
    }
    const r = benchCheckResponse(bench, intent)
    json(res, 200, { ...r, root: bench.root, board: boardOf(bench.slices) })
  }
}
