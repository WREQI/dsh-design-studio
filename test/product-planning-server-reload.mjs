import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

test('live plugin routes reload planning Markdown, classification and slice title in the same session', { timeout: 15000 }, async () => {
  const tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-planning-server-reload-')))
  const root = path.join(tmp, 'project')
  const canvas = path.join(root, 'design', 'canvas')
  const slicePath = 'design/slices/product/feat.reload.yaml'
  const docPath = 'docs/release.md'
  const heading = 'Release gates'
  const id = 'feat.reload'
  const session = 'planning-server-reload'
  const home = process.env.HOME
  const routes = new Map()
  const disposers = []
  const warnings = []
  const server = http.createServer((req, res) => {
    const handler = routes.get(new URL(req.url, 'http://localhost').pathname)
    if (handler) return handler(req, res)
    res.writeHead(404).end()
  })

  try {
    // The host shim supplies HTTP registration only; the plugin owns admission,
    // mounting, the session tracker and both route handlers.
    process.env.HOME = path.join(tmp, 'home')
    await Promise.all([process.env.HOME, canvas, path.join(root, 'docs'), path.dirname(path.join(root, slicePath))]
      .map(dir => fs.mkdir(dir, { recursive: true })))
    const { apply } = await import('../lib/index.js')
    const { sectionHash } = await import('../lib/product-planning/index.js')
    const firstMarkdown = '# Release gates\n\nOriginal launch checklist.\n'
    const nextMarkdown = '# Release gates\n\nRevised launch checklist.\n'
    const firstYaml = 'id: feat.reload\nkind: product\ntitle: Original launch card\nstatus: now\n'
    const nextYaml = firstYaml.replace('Original launch card', 'Revised launch card')
    const manifestPath = path.join(root, 'design', 'planning.json')
    const plan = (classification, body) => JSON.stringify({
      version: 1,
      documents: [docPath],
      requirements: [{
        id: 'R-release', source: { path: docPath, heading, sectionHash: sectionHash(body) },
        classification, sliceIds: [id], reason: 'Fixture for refresh regression', phase: '1',
      }],
    })
    await Promise.all([
      fs.writeFile(path.join(canvas, 'screen.html'), '<!doctype html><title>Fixture</title><h1>Fixture</h1>'),
      fs.writeFile(path.join(root, docPath), firstMarkdown),
      fs.writeFile(manifestPath, plan('rule', firstMarkdown)),
      fs.writeFile(path.join(root, slicePath), firstYaml),
    ])

    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = `http://127.0.0.1:${server.address().port}`
    apply({
      logger: { warn: message => warnings.push(message), info() {} },
      effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose) },
      get: () => null,
      webServer: {
        getOrigin: () => origin,
        register({ path: routePath, handler }) {
          routes.set(routePath, handler)
          return () => routes.delete(routePath)
        },
      },
    })

    async function request(route, query = {}, body) {
      const url = new URL(`/dsh-design-studio/api/${route}`, origin)
      url.search = new URLSearchParams({ session, ...query }).toString()
      const response = await fetch(url, {
        signal: AbortSignal.timeout(3000),
        ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      })
      const raw = await response.text()
      assert.equal(response.status, 200, `${url.pathname}: ${raw}\n${warnings.join('\n')}`)
      if (!body) assert.equal(response.headers.get('cache-control'), 'no-store')
      return JSON.parse(raw)
    }

    const opened = await request('open', {}, { session, target: canvas })
    assert.ok(opened.screens.some(screen => screen.key === 'screen.html'))

    const readPanels = () => Promise.all([
      request('planning'), request('planning', { path: docPath }), request('planning', { path: docPath, heading }),
      request('bench'), request('bench', { id }),
    ])

    function assertPanels([catalog, document, selected, bench, detail], { markdown, phrase, classification, title, yaml }) {
      const counts = { total: 1, unreviewed: 0, rule: 0, reference: 0, deferred: 0, [classification]: 1 }
      assert.equal(catalog.ok, true)
      assert.equal(catalog.root, root)
      assert.deepEqual(catalog.classification, counts)
      assert.deepEqual(catalog.documents.find(doc => doc.path === docPath)?.counts, counts)
      assert.equal(catalog.requirements.find(req => req.id === 'R-release')?.classification, classification)
      assert.equal(document.path, docPath)
      assert.ok(document.sections.some(section => section.heading === heading && section.content.includes(phrase)))
      assert.equal(selected.section.heading, heading)
      assert.ok(selected.section.content.includes(phrase))
      assert.equal(selected.section.sectionHash, sectionHash(markdown))
      assert.deepEqual(selected.requirements.map(req => [req.classification, req.sliceIds]), [[classification, [id]]])
      assert.deepEqual(selected.issues, [])
      assert.equal(bench.ok, true)
      assert.equal(bench.root, root)
      assert.deepEqual(bench.errors, [])
      assert.deepEqual(Object.fromEntries(Object.entries(bench.board).map(([column, cards]) => [column, cards.length])),
        { now: 1, blocked: 0, done: 0, forbid: 0 })
      assert.deepEqual(bench.board.now.map(card => [card.id, card.title, card.status]), [[id, title, 'now']])
      assert.equal(detail.ok, true)
      assert.equal(detail.path, slicePath)
      assert.deepEqual([detail.slice.id, detail.slice.title, detail.slice.status], [id, title, 'now'])
      assert.equal(detail.text, yaml)
    }

    assertPanels(await readPanels(), {
      markdown: firstMarkdown, phrase: 'Original launch checklist.', classification: 'rule',
      title: 'Original launch card', yaml: firstYaml,
    })
    await Promise.all([
      fs.writeFile(path.join(root, docPath), nextMarkdown),
      fs.writeFile(manifestPath, plan('reference', nextMarkdown)),
      fs.writeFile(path.join(root, slicePath), nextYaml),
    ])
    // Repeat the exact same HTTP queries, without reopening the session or cache busting.
    assertPanels(await readPanels(), {
      markdown: nextMarkdown, phrase: 'Revised launch checklist.', classification: 'reference',
      title: 'Revised launch card', yaml: nextYaml,
    })
    assert.equal(await fs.readFile(path.join(root, slicePath), 'utf8'), nextYaml, 'read routes must not write YAML')
  } finally {
    try {
      if (server.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
      for (const dispose of disposers.reverse()) dispose()
    } finally {
      if (home === undefined) delete process.env.HOME
      else process.env.HOME = home
      await fs.rm(tmp, { recursive: true, force: true })
    }
  }
})
