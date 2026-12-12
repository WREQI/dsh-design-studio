import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { sectionsOf } from '../lib/product-planning/index.js'
import { planningRoute } from '../lib/product-planning/routes.js'

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'planning-scope-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.mkdirSync(path.join(root, 'design', 'slices', 'product'), { recursive: true })
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true })
  fs.writeFileSync(path.join(root, 'README.md'), '# Readme\nbody\n')
  fs.writeFileSync(path.join(root, 'docs', 'plan.md'), '# Plan\n## Detail\nd\n')
  fs.writeFileSync(
    path.join(root, 'design', 'slices', 'product', 'feat.home.yaml'),
    'id: feat.home.grid\nkind: product\ntitle: Home\nscreen: home\nbindings: [nav.home]\nforbid: []\naccept: []\nstatus: now\ndepends: []\n',
  )
  fs.writeFileSync(
    path.join(root, 'design', 'slices', 'product', 'feat.other.yaml'),
    'id: feat.other.page\nkind: product\ntitle: Other\nscreen: other\nbindings: []\nforbid: []\naccept: []\nstatus: now\ndepends: []\n',
  )
  fs.writeFileSync(path.join(root, 'design', 'bindings.json'), JSON.stringify({ 'nav.home': 'feat.home.grid' }))
  return root
}

test('binding 过滤仅返回关联瘦要求与计数', async t => {
  const root = fixture(t)
  const p = 'docs/plan.md'
  const section = sectionsOf(fs.readFileSync(path.join(root, p), 'utf8')).find(s => s.heading === 'Plan')
  const reqs = [
    { id: 'R-home', source: { path: p, heading: section.heading, sectionHash: section.sectionHash }, classification: 'rule', sliceIds: ['feat.home.grid'], reason: 'x', phase: '1' },
    { id: 'R-other', source: { path: p, heading: section.heading, sectionHash: section.sectionHash }, classification: 'reference', sliceIds: ['feat.other.page'], reason: 'y', phase: '1' },
    { id: 'R-deferred', source: { path: p, heading: section.heading, sectionHash: section.sectionHash }, classification: 'deferred', sliceIds: ['feat.home.grid'], reason: 'z', phase: '2' },
  ]
  fs.writeFileSync(path.join(root, 'design', 'planning.json'), JSON.stringify({ version: 1, documents: [p, 'README.md'], requirements: reqs }))
  const route = planningRoute({ admit: () => true, tracker: { stateOf: () => ({ target: { kind: 'file', root } }) } })
  async function get(url) {
    let result
    await route({ method: 'GET', url }, {
      writeHead: (status, headers) => { result = { status, headers } },
      end: body => { result.body = JSON.parse(body.toString()) },
    })
    return result
  }
  const full = await get('/planning?session=s')
  assert.equal(full.body.requirements.length, 3)
  assert.deepEqual(full.body.classification, { total: 3, unreviewed: 0, rule: 1, reference: 1, deferred: 1 })
  const scoped = await get('/planning?session=s&binding=nav.home')
  assert.deepEqual(scoped.body.scope, { screens: [], bindings: ['nav.home'], sliceIds: ['feat.home.grid'] })
  assert.deepEqual(scoped.body.classification, { total: 2, unreviewed: 0, rule: 1, reference: 0, deferred: 1 })
  assert.deepEqual(scoped.body.requirements.map(r => r.id), ['R-home', 'R-deferred'])
  assert.ok(scoped.body.requirements.every(r => r.reason === undefined && r.phase === undefined))
  const byScreen = await get('/planning?session=s&screen=other')
  assert.deepEqual(byScreen.body.classification.total, 1)
  assert.equal(byScreen.body.requirements[0].id, 'R-other')

  for (const query of ['screen=missing', 'binding=nav.missing']) {
    const unmatched = await get(`/planning?session=s&${query}`)
    const empty = { total: 0, unreviewed: 0, rule: 0, reference: 0, deferred: 0 }
    assert.equal(unmatched.status, 200)
    assert.deepEqual(unmatched.body.scope.sliceIds, [])
    assert.deepEqual(unmatched.body.requirements, [])
    assert.deepEqual(unmatched.body.classification, empty)
    for (const doc of unmatched.body.documents) assert.deepEqual(doc.counts, empty)
  }
})

test('目录无 path 仍不含章节正文', async t => {
  const root = fixture(t)
  fs.writeFileSync(path.join(root, 'design', 'planning.json'), JSON.stringify({ version: 1, documents: ['README.md'], requirements: [] }))
  const route = planningRoute({ admit: () => true, tracker: { stateOf: () => ({ target: { kind: 'file', root } }) } })
  let body
  await route({ method: 'GET', url: '/planning?session=s&screen=home' }, {
    writeHead: () => {},
    end: raw => { body = JSON.parse(raw.toString()) },
  })
  const doc = body.documents.find(d => d.path === 'README.md')
  assert.ok(doc.sections.every(s => !('content' in s) && !('html' in s)))
})
