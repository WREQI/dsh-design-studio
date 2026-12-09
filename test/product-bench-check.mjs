/**
 * 四条检查 + 只读看板。虚构产品，不写真实产品名。
 *   node test/product-bench-check.mjs
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { stringifyYaml } from '../lib/product-bench/yaml-lite.js'
import { loadSlices } from '../lib/product-bench/loader.js'
import { checkIntent, checkForGeneration, benchCheckResponse, benchStatusLabel, constraintCycle } from '../lib/product-bench/check.js'
import { boardOf } from '../lib/product-bench/board.js'
import { sectionHash } from '../lib/product-planning/index.js'

let pass = 0
let fail = 0
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`✓ ${name}`) } else { fail++; console.log(`✗ ${name} ${extra}`) }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-check-'))
const P = path.join(tmp, 'design', 'slices', 'product')
const B = path.join(tmp, 'design', 'slices', 'business')
fs.mkdirSync(P, { recursive: true })
fs.mkdirSync(B, { recursive: true })
fs.mkdirSync(path.join(tmp, 'design', 'slices', 'tech'), { recursive: true })

fs.writeFileSync(path.join(P, 'feat.home.yaml'), stringifyYaml({
  id: 'feat.home', kind: 'product', title: '首页宫格', screen: 'home',
  bindings: ['nav.home', 'grid.card'], status: 'done',
}))
fs.writeFileSync(path.join(P, 'feat.checkout.yaml'), stringifyYaml({
  id: 'feat.checkout', kind: 'product', title: '结账页', screen: 'checkout',
  bindings: ['form.phone', 'form.submit'], status: 'now',
  forbid: ['代买', '后台九屏进一期'],
  depends: ['feat.home'],
}))
fs.writeFileSync(path.join(B, 'biz.ledger.yaml'), stringifyYaml({
  id: 'biz.ledger', kind: 'business', title: '账本', status: 'blocked',
  blocked_by: ['主体未触发'],
  forbid: ['卖广告位'],
}))
fs.writeFileSync(path.join(tmp, 'design', 'slices', 'tech', 'adr-one.yaml'), stringifyYaml({
  id: 'adr-one', kind: 'tech', title: '不换框架', status: 'done',
  overturn: '多人同时写库', protect: ['js/core/'],
}))
fs.writeFileSync(path.join(tmp, 'design', 'bindings.json'), JSON.stringify({
  'form.submit': 'feat.checkout',
  'form.phone': 'feat.checkout',
  'nav.home': 'feat.home',
}))
fs.writeFileSync(path.join(tmp, 'design', 'protect.txt'), 'js/core/\njs/robots/\n')
fs.writeFileSync(path.join(tmp, 'design', 'planning.json'), JSON.stringify({ version: 1, documents: [], requirements: [] }))

const pack = loadSlices(tmp)
const bench = { ...pack, root: tmp }

{
  const r = checkIntent(bench, { screens: ['home'], bindings: ['form.submit'], files: ['css/site.css'], actions: ['发邮件'] })
  check('四条全过', r.ok, (r.failures || []).map((f) => f.message).join(';'))
}

{
  fs.writeFileSync(path.join(tmp, 'README.md'), '# 新章节\n未梳理\n')
  const r = checkIntent(bench, { screens: ['home'] })
  check('无关未梳理章节不影响当前范围', r.status === 'pass' && !r.reviews.some(f => f.code === 'section_unreviewed'))
  const requirement = { id: 'req.home', source: { path: 'README.md', heading: '新章节', sectionHash: sectionHash('# 新章节\n旧内容') }, classification: 'rule', sliceIds: ['feat.home'], reason: '', phase: '一期' }
  fs.writeFileSync(path.join(tmp, 'design', 'planning.json'), JSON.stringify({ version: 1, documents: [], requirements: [requirement] }))
  const changed = checkIntent(bench, { screens: ['home'] })
  check('相关来源变更待复核', changed.status === 'review' && changed.reviews.some(f => f.code === 'source_changed'))
  const unrelated = checkIntent(bench, { screens: ['checkout'] })
  check('无关来源变更不影响当前范围', unrelated.status === 'pass')
  const bindScope = checkIntent(bench, { bindings: ['nav.home'] })
  check('绑定范围来源变更待复核', bindScope.status === 'review' && bindScope.reviews.some((f) => f.code === 'source_changed'))
  check('无关绑定不受来源变更影响', checkIntent(bench, { bindings: ['form.phone'] }).status === 'pass')
  const genPass = checkForGeneration(bench, { screens: ['checkout'], bindings: ['form.phone'], files: ['css/site.css'], actions: ['发邮件'] })
  check('生成契约 pass 可写', genPass.status === 'pass' && genPass.writable && genPass.ok)
  const genReview = checkForGeneration(bench, { screens: ['home'] })
  check('生成契约 review 不可写', genReview.status === 'review' && !genReview.writable && !genReview.ok)
  const genBlock = checkForGeneration(bench, { screens: ['home'], actions: ['代买'] })
  check('生成契约 block 不可写', genBlock.status === 'block' && !genBlock.writable && !genBlock.ok)
  requirement.classification = 'deferred'
  requirement.source.sectionHash = sectionHash('# 新章节\n未梳理\n')
  fs.writeFileSync(path.join(tmp, 'design', 'planning.json'), JSON.stringify({ version: 1, documents: [], requirements: [requirement] }))
  check('相关后续阶段待复核', checkIntent(bench, { screens: ['home'] }).reviews.some(f => f.code === 'deferred_requirement'))
  check('硬失败优先阻断', checkIntent(bench, { screens: ['home'], actions: ['代买'] }).status === 'blocked')
  fs.writeFileSync(path.join(tmp, 'design', 'planning.json'), JSON.stringify({ version: 1, documents: [], requirements: [] }))
  fs.unlinkSync(path.join(tmp, 'README.md'))
}

{
  const reqUnrev = { id: 'req.home.unrev', source: { path: 'README.md', heading: '未梳章节', sectionHash: 'deadbeef' }, classification: 'unreviewed', sliceIds: ['feat.home'], reason: '', phase: '一期' }
  fs.writeFileSync(path.join(tmp, 'design', 'planning.json'), JSON.stringify({ version: 1, documents: [], requirements: [reqUnrev] }))
  const relatedUnrev = checkIntent(bench, { screens: ['home'] })
  check('关联未梳理要求待复核', relatedUnrev.status === 'review' && relatedUnrev.reviews.some((f) => f.code === 'requirement_unreviewed' && f.id === 'req.home.unrev'))
  check('无关未梳理要求不影响当前范围', checkIntent(bench, { screens: ['checkout'] }).status === 'pass')
  fs.writeFileSync(path.join(tmp, 'design', 'planning.json'), JSON.stringify({ version: 1, documents: [], requirements: [] }))
}


{
  const r = checkIntent(bench, { screens: ['index'] })
  check('无别名时 index 未入图', !r.ok && r.failures.some((f) => f.code === 'no-screen'))
}

{
  fs.writeFileSync(path.join(tmp, 'design', 'screen-aliases.json'), JSON.stringify({ index: 'home' }))
  check('别名 index→home 裸键 pass', checkIntent(bench, { screens: ['index'] }).ok)
  check('别名 index→home .html pass', checkIntent(bench, { screens: ['index.html'] }).ok)
  fs.writeFileSync(path.join(tmp, 'README.md'), '# 新章节\n未梳理\n')
  const reqHome = { id: 'req.alias.home', source: { path: 'README.md', heading: '新章节', sectionHash: sectionHash('# 新章节\n旧内容') }, classification: 'rule', sliceIds: ['feat.home'], reason: '', phase: '一期' }
  fs.writeFileSync(path.join(tmp, 'design', 'planning.json'), JSON.stringify({ version: 1, documents: [], requirements: [reqHome] }))
  check('别名后规划范围落到 home', checkIntent(bench, { screens: ['index'] }).reviews.some((f) => f.code === 'source_changed'))
  fs.writeFileSync(path.join(tmp, 'design', 'planning.json'), JSON.stringify({ version: 1, documents: [], requirements: [] }))
  try { fs.unlinkSync(path.join(tmp, 'README.md')) } catch { /* */ }
  fs.unlinkSync(path.join(tmp, 'design', 'screen-aliases.json'))
}

{
  const r = checkIntent(bench, { screens: ['screen-home'] })
  check('screen- 前缀匹配 home 切片', r.ok, (r.failures || []).map((f) => f.message).join(';'))
}

{
  const r = checkIntent(bench, { screens: ['admin'] })
  check('屏未入图失败', !r.ok && r.failures.some((f) => f.code === 'no-screen'))
}

{
  const r = checkIntent(bench, { bindings: ['form.ghost'] })
  check('新绑定未入图失败', !r.ok && r.failures.some((f) => f.code === 'unbound'))
}

{
  const r = checkIntent(bench, { files: ['js/core/kit.js'] })
  check('保护清单拦住 kit.js', !r.ok && r.failures.some((f) => f.code === 'protected' && f.message.includes('kit.js')))
}

{
  const r = checkIntent(bench, { actions: ['代买'] })
  check('禁边拦住代买', !r.ok && r.failures.some((f) => f.code === 'forbidden'))
}

{
  const cyc = [
    { id: 'a', depends: ['b'] },
    { id: 'b', depends: ['a'] },
  ]
  const hit = constraintCycle(cyc)
  check('约束层环检测', hit && hit.includes('a') && hit.includes('b'))
  check('无环 depends 通过', !constraintCycle(bench.slices))
}

{
  fs.unlinkSync(path.join(tmp, 'design', 'planning.json'))
  const noManifest = checkIntent(bench, { screens: ['home'] })
  check('规划登记缺失须复核', noManifest.status === 'review' && noManifest.reviews.some((f) => f.code === 'manifest_missing'))
  fs.writeFileSync(path.join(tmp, 'design', 'planning.json'), JSON.stringify({ version: 1, documents: [], requirements: [] }))
}


{
  check('三态中文标签', benchStatusLabel('pass') === '检查通过' && benchStatusLabel('review') === '待复核' && benchStatusLabel('block') === '阻断')
  const api = benchCheckResponse(bench, { screens: ['checkout'], bindings: ['form.phone'], files: ['css/site.css'], actions: ['发邮件'] })
  check('bench 响应含 statusLabel 与 generation', api.statusLabel === '检查通过' && api.writable && api.generation.status === 'pass' && api.generation.writable)
  const blockedApi = benchCheckResponse(bench, { actions: ['代买'] })
  check('bench 阻断 generation 不可写', blockedApi.status === 'blocked' && blockedApi.statusLabel === '阻断' && !blockedApi.writable && blockedApi.generation.status === 'block')
}

{
  const board = boardOf(bench.slices)
  check('看板四列都有', board.now.length === 1 && board.blocked.length === 1 && board.done.length >= 1 && board.forbid.length >= 2)
  check('现在改是结账页', board.now[0].id === 'feat.checkout')
  check('禁边含代买', board.forbid.some((x) => x.title === '代买'))
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
