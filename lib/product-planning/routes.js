import { loadPlanning, documentHistory, documentTitle, requirementClassificationCounts, slimPlanningRequirement, slimPlanningIssue, relatedSliceIdsForScope, planningRequirementsForSliceIds, planningIssuesForSliceIds } from './index.js'


function planningQueryList(url, ...names) {
  const out = []
  for (const name of names) {
    for (const v of url.searchParams.getAll(name)) {
      for (const part of v.split(',')) {
        const t = part.trim()
        if (t) out.push(t)
      }
    }
  }
  return [...new Set(out)]
}

export function planningRoute({ admit, tracker }) {
  return async function route(req, res) {
    if (!admit(req, res)) return
    const json = (status, data) => { const body = Buffer.from(JSON.stringify(data)); res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(body) }
    if (req.method !== 'GET') return json(405, { error: 'method not allowed' })
    const url = new URL(req.url, 'http://x'), session = url.searchParams.get('session') || ''
    let start = ''
    try { const target = tracker.stateOf(session).target; if (target?.kind === 'file') start = target.root || '' } catch {}
    if (!start) { try { start = tracker.cwdOf(session) || '' } catch {} }
    const data = loadPlanning(start)
    const rel = url.searchParams.get('path'), heading = url.searchParams.get('heading'), query = (url.searchParams.get('q') || '').trim().toLocaleLowerCase()
    if (rel !== null) {
      const doc = data.documents.find(d => d.path === rel)
      if (!doc) return json(404, { error: 'document not found' })
      if (url.searchParams.get('history') === '1') {
        try {
          const hist = documentHistory(data.root, rel, { heading: heading !== null ? heading : undefined })
          return json(200, { path: rel, ...(heading !== null ? { heading } : {}), history: hist })
        } catch (e) {
          if (e?.message === '未登记文档' || e?.message === '非法文档路径' || e?.message === '不支持的文档路径') return json(404, { error: e.message })
          return json(200, { path: rel, history: [], error: '历史不可用' })
        }
      }
      if (heading !== null) {
        const sections = doc.sections.filter(s => s.heading === heading)
        if (sections.length !== 1) return json(400, { error: 'section missing or ambiguous' })
        return json(200, { path: rel, section: sections[0], requirements: data.requirements.filter(r => r.source.path === rel && r.source.heading === heading), issues: data.issues.filter(i => i.path === rel && i.heading === heading) })
      }
      return json(200, { ...doc, requirements: data.requirements.filter(r => r.source.path === rel), issues: data.issues.filter(i => i.path === rel || data.requirements.some(r => r.id === i.id && r.source.path === rel)) })
    }
    const scopeScreens = planningQueryList(url, 'screen', 'screens')
    const scopeBindings = planningQueryList(url, 'binding', 'bindings')
    const scope = relatedSliceIdsForScope(data.root, { screens: scopeScreens, bindings: scopeBindings })
    const sliceIds = scope.sliceIds
    const scopedReqs = sliceIds ? planningRequirementsForSliceIds(data.requirements, sliceIds) : data.requirements
    const scopedIssues = sliceIds ? planningIssuesForSliceIds(data.issues, data.requirements, sliceIds) : data.issues
    const countOpts = sliceIds ? { sliceIds } : {}
    const sectionMatchesQuery = s => !query || s.content.toLocaleLowerCase().includes(query) || (s.heading && s.heading.toLocaleLowerCase().includes(query))
    const documents = data.documents.map(d => ({
      path: d.path,
      title: documentTitle(d.sections, d.path),
      counts: requirementClassificationCounts(data.requirements, { path: d.path, ...countOpts }),
      sections: d.sections
        .filter(sectionMatchesQuery)
        .map(({ content, html, ...s }) => s),
    })).filter(d => !query || d.path.toLocaleLowerCase().includes(query) || d.title.toLocaleLowerCase().includes(query) || d.sections.length)
    return json(200, {
      ok: data.ok,
      root: data.root,
      ...(sliceIds ? {
        scope: {
          screens: scope.screens,
          bindings: scope.bindings,
          sliceIds: [...sliceIds].sort(),
        },
      } : {}),
      classification: requirementClassificationCounts(data.requirements, countOpts),
      documents,
      requirements: scopedReqs.map(r => slimPlanningRequirement(r, data.documents)),
      issues: scopedIssues.map(slimPlanningIssue),
    })
  }
}