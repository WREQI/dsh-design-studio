import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { sectionsOf, sectionHash, loadPlanning, documentHistory, documentTitle, requirementClassificationCounts } from '../lib/product-planning/index.js'
import { renderPlanningHtml } from '../lib/product-planning/markdown-render.js'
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


test('标题取首个 h1，章节 level 对应 # 与 ##', () => {
  const readme = sectionsOf('# RoboLabs\n\nintro\n\n## 一、定位\n\n## 二、架构\nbody')
  assert.equal(documentTitle(readme, 'README.md'), 'RoboLabs')
  assert.equal(readme.find(s => s.heading === 'RoboLabs').level, 1)
  assert.equal(readme.find(s => s.heading === '一、定位').level, 2)
  assert.equal(readme.find(s => s.heading === '二、架构').level, 2)
  const plain = sectionsOf('no heading\n')
  assert.equal(documentTitle(plain, 'docs/notes.md'), 'notes')
})

test('目录路由不含章节 content/html 且带 title', async t => {
  const root = fixture(t)
  fs.writeFileSync(path.join(root, 'README.md'), '# RoboLabs\n\n## 一、定位\nx\n')
  const route = planningRoute({ admit: () => true, tracker: { stateOf: () => ({ target: { kind: 'file', root } }) } })
  async function get(url) { let result; await route({ method: 'GET', url }, { writeHead: (status, headers) => { result = { status, headers } }, end: body => { result.body = JSON.parse(body.toString()) } }); return result }
  const list = await get('/planning?session=s')
  assert.equal(list.status, 200)
  const readme = list.body.documents.find(d => d.path === 'README.md')
  assert.equal(readme.title, 'RoboLabs')
  assert.ok(readme.sections.every(s => !('content' in s) && !('html' in s) && s.level >= 1))
  const hit = await get('/planning?session=s&q=定位')
  assert.ok(hit.body.documents.some(d => d.sections.some(s => s.heading === '一、定位')))
})

test('目录路由带 classification 汇总与文档 counts', async t => {
  const root = fixture(t)
  const p = 'docs/nested/plan.md'
  const section = sectionsOf(fs.readFileSync(path.join(root, p), 'utf8'))[0]
  const reqs = [
    { id: 'R-rule', source: { path: p, heading: section.heading, sectionHash: section.sectionHash }, classification: 'rule', sliceIds: [], reason: '', phase: '1' },
    { id: 'R-ref', source: { path: 'README.md', heading: 'Readme', sectionHash: 'deadbeef' }, classification: 'reference', sliceIds: [], reason: '', phase: '1' },
    { id: 'R-def', source: { path: p, heading: section.heading, sectionHash: section.sectionHash }, classification: 'deferred', sliceIds: [], reason: '', phase: '2' },
    { id: 'R-unrev', source: { path: 'README.md', heading: 'Readme', sectionHash: 'deadbeef' }, classification: 'unreviewed', sliceIds: [], reason: '', phase: '1' },
  ]
  fs.writeFileSync(path.join(root, 'design', 'planning.json'), JSON.stringify({ version: 1, documents: [p, 'README.md'], requirements: reqs }))
  const route = planningRoute({ admit: () => true, tracker: { stateOf: () => ({ target: { kind: 'file', root } }) } })
  async function get(url) { let result; await route({ method: 'GET', url }, { writeHead: (status, headers) => { result = { status, headers } }, end: body => { result.body = JSON.parse(body.toString()) } }); return result }
  const list = await get('/planning?session=s')
  assert.deepEqual(list.body.classification, { total: 4, unreviewed: 1, rule: 1, reference: 1, deferred: 1 })
  const doc = list.body.documents.find(d => d.path === p)
  assert.deepEqual(doc.counts, { total: 2, unreviewed: 0, rule: 1, reference: 0, deferred: 1 })
  assert.equal(requirementClassificationCounts(reqs).total, 4)
  const slim = list.body.requirements.find(r => r.id === 'R-rule')
  assert.equal(slim.classification, 'rule')
  assert.deepEqual(slim.sliceIds, [])
  assert.equal(slim.source.path, p)
  assert.equal(slim.source.heading, section.heading)
  assert.equal(slim.source.line, section.line)
  assert.equal(slim.reason, undefined)
  assert.equal(slim.phase, undefined)
  assert.ok(list.body.issues.every(i => !('sliceId' in i)))
  const docFull = await get('/planning?session=s&path=' + encodeURIComponent(p))
  assert.equal(docFull.body.requirements[0].reason, '')
  assert.equal(docFull.body.requirements[0].phase, '1')
})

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

test('路由返回 text 与消毒 html 并拒绝未发现文件', async t => {
  const root = fixture(t)
  const route = planningRoute({ admit: () => true, tracker: { stateOf: () => ({ target: { kind: 'file', root } }) } })
  async function get(url) { let result; await route({ method: 'GET', url }, { writeHead: (status, headers) => { result = { status, headers } }, end: body => { result.body = JSON.parse(body.toString()) } }); return result }
  const response = await get('/planning?session=s&path=docs%2Fnested%2Fplan.md')
  assert.equal(response.status, 200)
  assert.match(response.headers['Content-Type'], /application\/json/)
  assert.match(response.body.text, /original/)
  assert.match(response.body.html, /<p>original<\/p>/)
  assert.doesNotMatch(response.body.html, /^#/m)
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

const ROBO_ARCH_SNIPPET = `## 二、商业化架构（客户 × 深度 × 工具）

六件事是同一条链，不是六个模块：**卖给谁 → 先做谁 → 做多深 → 为什么回来 → 跟谁抢 → 钱从哪来、站能不能开着。**

| 层 | 卖什么 | 靠哪把工具 | 何时 |
|---|---|---|---|
| L1 展示 | 免费引流，3D + 机型页 | T1 承接（T4 二期，一期没有筛选器） | 一期 |
| L2 导购 | 帮买家判断买不买 | T3 标称稿 | 一期上 T3 |

\`inline\` and **bold** plus *italic*.

<script>alert(1)</script><img src=x onerror=alert(1)>
`

test('GFM 渲染为消毒 HTML', () => {
  const html = renderPlanningHtml('# Title\n\n**bold** *italic* `\`code\``\n\n- one\n- two\n\n```js\nx()\n```')
  assert.match(html, /<h1[^>]*>Title<\/h1>/)
  assert.doesNotMatch(html, /^#/m)
  assert.match(html, /<strong>bold<\/strong>/)
  assert.match(html, /<em>italic<\/em>/)
  assert.match(html, /<code>code<\/code>/)
  assert.match(html, /<pre>/)
  assert.match(html, /<ul>/)
  assert.doesNotMatch(html, /<script/i)
  assert.doesNotMatch(html, /onerror/i)
})

test('RoboLabs 商业化架构片段表格回归', () => {
  const html = renderPlanningHtml(ROBO_ARCH_SNIPPET)
  assert.match(html, /<h2[^>]*>二、商业化架构/)
  assert.match(html, /<table>/)
  assert.match(html, /<th[^>]*>层<\/th>/)
  assert.match(html, /L1 展示/)
  assert.doesNotMatch(html, /<script/i)
})

test('loadPlanning 与历史条目附带 html', t => {
  const root = fixture(t)
  registerDoc(root, 'docs/nested/plan.md')
  const loaded = loadPlanning(root)
  const doc = loaded.documents.find(d => d.path === 'docs/nested/plan.md')
  assert.match(doc.html, /<h1[^>]*>Plan<\/h1>/)
  assert.ok(doc.sections.every(s => typeof s.html === 'string' && s.html.length))
  execFileSync('git', ['-C', root, 'init', '-q'])
  execFileSync('git', ['-C', root, 'config', 'user.email', 't@test'])
  execFileSync('git', ['-C', root, 'config', 'user.name', 't'])
  execFileSync('git', ['-C', root, 'add', 'docs/nested/plan.md', 'design/planning.json'])
  execFileSync('git', ['-C', root, 'commit', '-q', '-m', 'v1'])
  const hist = documentHistory(root, 'docs/nested/plan.md')
  assert.match(hist[0].html, /<h1[^>]*>Plan<\/h1>/)
})

test('历史路由保留 patch 并返回 html', async t => {
  const root = fixture(t)
  registerDoc(root, 'README.md')
  execFileSync('git', ['-C', root, 'init', '-q'])
  execFileSync('git', ['-C', root, 'config', 'user.email', 't@test'])
  execFileSync('git', ['-C', root, 'config', 'user.name', 't'])
  execFileSync('git', ['-C', root, 'add', 'README.md', 'design/planning.json'])
  execFileSync('git', ['-C', root, 'commit', '-q', '-m', 'init readme'])
  const route = planningRoute({ admit: () => true, tracker: { stateOf: () => ({ target: { kind: 'file', root } }) } })
  async function get(url) { let result; await route({ method: 'GET', url }, { writeHead: (status, headers) => { result = { status, headers } }, end: body => { result.body = JSON.parse(body.toString()) } }); return result }
  const hist = await get('/planning?session=s&path=README.md&history=1')
  assert.equal(hist.status, 200)
  assert.match(hist.body.history[0].text, /hello/)
  assert.match(hist.body.history[0].html, /hello/)
  assert.ok('patch' in hist.body.history[0])
})

