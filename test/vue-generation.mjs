import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { planVueGeneration, checkVueGeneration, applyVueGeneration } from '../lib/vue-generation.js'
import { checkIntent } from '../lib/product-bench/check.js'
import { loadBench } from '../lib/product-bench/loader.js'

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vue-generation-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.mkdirSync(path.join(root, 'design', 'slices'), { recursive: true })
  fs.mkdirSync(path.join(root, 'src', 'page'), { recursive: true })
  fs.writeFileSync(path.join(root, 'README.md'), '# plan\noriginal')
  return root
}

const options = { template: '<div>hello</div>', logic: 'export {}\n', screens: ['home'], bindings: ['go'], actions: ['open'] }
const plan = root => planVueGeneration(root, 'src/page', options)

const pass = ({ baseline }) => ({ status: 'pass', ok: true, baseline, failures: [], reviews: [] })

test('生成 index.vue + index.ts 且界面引用逻辑', async t => {
  const root = setup(t), p = plan(root)
  assert.match(p.files[0].content, /src="\.\/index\.ts"/)
  const { written, check } = await applyVueGeneration(p, pass)
  assert.deepEqual(written, ['src/page/index.vue', 'src/page/index.ts'])
  assert.equal(check.status, 'pass')
  assert.match(fs.readFileSync(path.join(root, 'src/page/index.vue'), 'utf8'), /src="\.\/index\.ts"/)
  assert.equal(fs.readFileSync(path.join(root, 'src/page/index.ts'), 'utf8'), 'export {}\n')
})

test('向检查器提供生成器自算路径与完整上下文', async t => {
  const root = setup(t), p = plan(root)
  const result = await checkVueGeneration(p, args => {
    assert.deepEqual(args.files, ['src/page/index.vue', 'src/page/index.ts'])
    assert.deepEqual([args.screens, args.bindings, args.actions], [['home'], ['go'], ['open']])
    assert.equal(typeof args.baseline, 'string')
    return { status: 'pass', baseline: args.baseline }
  })
  assert.equal(result.status, 'pass')
  assert.equal(result.ok, true)
  assert.ok(result.planningIssues.some(i => i.code === 'manifest_missing'))
})

test('已有业务 index.ts 拒绝覆盖且无 vue 残留', async t => {
  const root = setup(t), file = path.join(root, 'src/page/index.ts')
  fs.writeFileSync(file, 'user logic')
  await assert.rejects(applyVueGeneration(plan(root), pass), /目标已存在|EEXIST/)
  assert.equal(fs.readFileSync(file, 'utf8'), 'user logic')
  assert.equal(fs.existsSync(path.join(root, 'src/page/index.vue')), false)
})

test('protect 命中经三态 blocked 不写', async t => {
  const root = setup(t)
  fs.mkdirSync(path.join(root, 'js', 'core', 'page'), { recursive: true })
  const p = planVueGeneration(root, 'js/core/page', { ...options, screens: ['home'], bindings: [], actions: [] })
  const bench = loadBench(root)
  const gate = args => checkIntent(bench, { screens: args.screens, bindings: args.bindings, files: args.files, actions: args.actions })
  await assert.rejects(applyVueGeneration(p, gate), err => {
    assert.equal(err.code, 'CHECK_BLOCKED')
    assert.equal(err.check.status, 'blocked')
    assert.ok(err.check.failures.some(f => f.code === 'protected'))
    return true
  })
  assert.equal(fs.existsSync(path.join(root, 'js/core/page/index.vue')), false)
})

test('检查后规划或计划变化均拒绝写入', async t => {
  const root = setup(t), p = plan(root)
  await assert.rejects(checkVueGeneration(p, () => { fs.writeFileSync(path.join(root, 'README.md'), '# changed'); return pass({ baseline: p.planningBaseline }) }), /基线已改变/)
  const next = plan(root)
  await assert.rejects(checkVueGeneration(next, () => { next.files[0].content = 'changed'; return pass({ baseline: next.planningBaseline }) }), /计划或基线已改变/)
  await assert.rejects(applyVueGeneration(p, args => { fs.writeFileSync(path.join(root, 'README.md'), '# x'); return pass(args) }), /基线已改变/)
  assert.equal(fs.existsSync(path.join(root, 'src/page/index.vue')), false)
})

test('review 不冒充 pass，不写盘', async t => {
  const root = setup(t), p = plan(root)
  await assert.rejects(applyVueGeneration(p, ({ baseline }) => ({ status: 'review', ok: false, baseline, failures: [], reviews: [{ message: '须复核' }] })), err => {
    assert.equal(err.code, 'CHECK_REVIEW')
    assert.equal(err.check.status, 'review')
    assert.notEqual(err.check.ok, true)
    return true
  })
  assert.equal(fs.existsSync(path.join(root, 'src/page/index.vue')), false)
})

test('并发目录替换无部分写入', async t => {
  const root = setup(t)
  const attempts = await Promise.allSettled([applyVueGeneration(plan(root), pass), applyVueGeneration(plan(root), pass)])
  const ok = attempts.filter(r => r.status === 'fulfilled')
  const bad = attempts.filter(r => r.status === 'rejected')
  assert.equal(ok.length, 1)
  assert.equal(bad.length, 1)
  const vue = path.join(root, 'src/page/index.vue')
  const ts = path.join(root, 'src/page/index.ts')
  assert.equal(fs.existsSync(vue), true)
  assert.equal(fs.existsSync(ts), true)
  assert.match(fs.readFileSync(vue, 'utf8'), /hello/)
})

test('拒绝路径逃逸、目录链接和缺失检查上下文', t => {
  const root = setup(t)
  assert.throws(() => planVueGeneration(root, '../escape', options))
  fs.symlinkSync(os.tmpdir(), path.join(root, 'src', 'link'))
  assert.throws(() => planVueGeneration(root, 'src/link', options))
  assert.throws(() => planVueGeneration(root, 'src/page', { template: '', logic: '' }), /检查上下文/)
})

test('没有检查器时拒绝写入', async t => {
  const root = setup(t)
  await assert.rejects(applyVueGeneration(plan(root)), /检查不可用/)
})