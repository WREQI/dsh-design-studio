import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { planVueGeneration, checkVueGeneration, applyVueGeneration } from '../lib/vue-generation.js'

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

test('生成文件计划并向检查器提供完整上下文，但永不自动通过', async t => {
  const root = setup(t), p = plan(root)
  assert.match(p.files[0].content, /src="\.\/index\.ts"/)
  const result = await checkVueGeneration(p, args => {
    assert.deepEqual(args.files, ['src/page/index.vue', 'src/page/index.ts'])
    assert.deepEqual([args.screens, args.bindings, args.actions], [['home'], ['go'], ['open']])
    return { status: 'pass', baseline: args.baseline }
  })
  assert.equal(result.status, 'review')
  assert.ok(result.planningIssues.some(i => i.code === 'manifest_missing'))
  await assert.rejects(applyVueGeneration(p), /自动写入已禁用/)
  assert.equal(fs.existsSync(path.join(root, 'src/page/index.vue')), false)
})

test('规划或计划变化均拒绝', async t => {
  const root = setup(t), p = plan(root)
  await assert.rejects(checkVueGeneration(p, () => { fs.writeFileSync(path.join(root, 'README.md'), '# changed'); return { status: 'pass' } }), /基线已改变/)
  const next = plan(root)
  await assert.rejects(checkVueGeneration(next, () => { next.files[0].content = 'changed'; return { status: 'pass' } }), /计划或基线已改变/)
})

test('拒绝路径逃逸、目录链接和缺失检查上下文', t => {
  const root = setup(t)
  assert.throws(() => planVueGeneration(root, '../escape', options))
  fs.symlinkSync(os.tmpdir(), path.join(root, 'src', 'link'))
  assert.throws(() => planVueGeneration(root, 'src/link', options))
  assert.throws(() => planVueGeneration(root, 'src/page', { template: '', logic: '' }), /检查上下文/)
})
