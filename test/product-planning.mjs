import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { sectionsOf, sectionHash, loadPlanning, documentHistory } from '../lib/product-planning/index.js'
import { planningRoute } from '../lib/product-planning/routes.js'

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'planning-test-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.mkdirSync(path.join(root, 'design', 'slices'), { recursive: true })
  fs.mkdirSync(path.join(root, 'docs', 'nested'), { recursive: true })
  fs.writeFileSync(path.join(root, 'README.md'), '# Readme\nhello\n')
  fs.writeFileSync(path.join(root, 'docs', 'nested', 'plan.md'), '# Plan\noriginal\n\n## Next\nfuture\n')
  return root
}

function registerDoc(root, rel) {
  const file = path.join(root, 'design', 'planning.json')
  let manifest = { version: 1, documents: [], requirements: [] }
  if (fs.existsSync(file)) manifest = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (!manifest.documents.includes(rel)) manifest.documents.push(rel)
  fs.writeFileSync(file, JSON.stringify(manifest))
}

test('章节哈希稳定且代码块标题不算章节', () => {
  const list = sectionsOf('# A\r\nbody  \r\n```\n# code\r\n```\r\n## B\r\nend')
  assert.equal(list.length, 2)
  assert.equal(list[0].sectionHash, sectionHash('# A\nbody\n```\n# code\n```'))
})

test('递归发现全文、未梳理、失联及来源变更', t => {
  const root = fixture(t), p = 'docs/nested/plan.md'
  const section = sectionsOf(fs.readFileSync(path.join(root, p), 'utf8'))[0]
  const req = { id: 'R1', source: { path: p, heading: section.heading, sectionHash: section.sectionHash }, classification: 'rule', sliceIds: ['missing'], reason: '', phase: '1' }
  fs.writeFileSync(path.join(root, 'design', 'planning.json'), JSON.stringify({ version: 1, documents: [p], requirements: [req] }))
  let result = loadPlanning(root)
  assert.equal(result.documents.length, 2)
  assert.ok(result.issues.some(i => i.code === 'section_unreviewed' && i.heading === 'Next'))
  assert.ok(result.issues.some(i => i.code === 'slice_missing'))
  assert.ok(!result.issues.some(i => i.code === 'source_changed'))
  fs.writeFileSync(path.join(root, p), '# Plan\nchanged\n\n## Next\nfuture\n')
  result = loadPlanning(root)
  assert.ok(result.issues.some(i => i.code === 'source_changed'))
})

test('拒绝链接及遍历，历史仅限已登记文档', t => {
  const root = fixture(t)
  fs.symlinkSync('/etc/passwd', path.join(root, 'docs', 'outside.md'))
  assert.ok(loadPlanning(root).issues.some(i => i.code === 'symlink'))
  assert.throws(() => documentHistory(root, '../README.md'), /非法文档路径/)
  assert.throws(() => documentHistory(root, 'docs/outside.md'), /不支持的文档路径|不允许符号链接/)
  execFileSync('git', ['-C', root, 'init', '-q'])
  assert.throws(() => documentHistory(root, 'README.md'), /未登记文档/)
  registerDoc(root, 'README.md')
  assert.throws(() => documentHistory(root, 'README.md'), /commits yet|not a git repository|Command failed/i)
})

test('Git 历史返回正文与补丁，章节可按标题截取', t => {
  const root = fixture(t)
  registerDoc(root, 'docs/nested/plan.md')
  execFileSync('git', ['-C', root, 'init', '-q'])
  execFileSync('git', ['-C', root, 'config', 'user.email', 't@test'])
  execFileSync('git', ['-C', root, 'config', 'user.name', 't'])
  execFileSync('git', ['-C', root, 'add', 'docs/nested/plan.md', 'design/planning.json'])
  execFileSync('git', ['-C', root, 'commit', '-q', '-m', 'v1'])
  fs.writeFileSync(path.join(root, 'docs', 'nested', 'plan.md'), '# Plan\nsecond\n\n## Next\nfuture\n')
  execFileSync('git', ['-C', root, 'add', 'docs/nested/plan.md'])
  execFileSync('git', ['-C', root, 'commit', '-q', '-m', 'v2'])
  const hist = documentHistory(root, 'docs/nested/plan.md')
  assert.equal(hist.length, 2)
  assert.match(hist[0].text, /second/)
  assert.match(hist[1].text, /original/)
  assert.ok(hist.some(h => h.patch && h.patch.includes('Plan')))
  const secHist = documentHistory(root, 'docs/nested/plan.md', { heading: 'Plan' })
  assert.match(secHist[0].section.content, /# Plan\nsecond/)
  assert.match(secHist[1].section.content, /# Plan\noriginal/)
})

test('路由返回文本而非 HTML 并拒绝未发现文件', async t => {
  const root = fixture(t)
  const route = planningRoute({ admit: () => true, tracker: { stateOf: () => ({ target: { kind: 'file', root } }) } })
  async function get(url) { let result; await route({ method: 'GET', url }, { writeHead: (status, headers) => { result = { status, headers } }, end: body => { result.body = JSON.parse(body.toString()) } }); return result }
  const response = await get('/planning?session=s&path=docs%2Fnested%2Fplan.md')
  assert.equal(response.status, 200)
  assert.match(response.headers['Content-Type'], /application\/json/)
  assert.match(response.body.text, /original/)
  assert.equal((await get('/planning?session=s&path=..%2FREADME.md')).status, 404)
})

test('历史路由拒绝未登记文档，已登记返回正文', async t => {
  const root = fixture(t)
  registerDoc(root, 'README.md')
  execFileSync('git', ['-C', root, 'init', '-q'])
  execFileSync('git', ['-C', root, 'config', 'user.email', 't@test'])
  execFileSync('git', ['-C', root, 'config', 'user.name', 't'])
  execFileSync('git', ['-C', root, 'add', 'README.md', 'design/planning.json'])
  execFileSync('git', ['-C', root, 'commit', '-q', '-m', 'init readme'])
  const route = planningRoute({ admit: () => true, tracker: { stateOf: () => ({ target: { kind: 'file', root } }) } })
  async function get(url) { let result; await route({ method: 'GET', url }, { writeHead: (status, headers) => { result = { status, headers } }, end: body => { result.body = JSON.parse(body.toString()) } }); return result }
  assert.equal((await get('/planning?session=s&path=docs%2Fnested%2Fplan.md&history=1')).status, 404)
  const hist = await get('/planning?session=s&path=README.md&history=1')
  assert.equal(hist.status, 200)
  assert.match(hist.body.history[0].text, /hello/)
})