import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { planVueGeneration, applyVueGeneration } from '../lib/vue-generation.js'

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vue-generation-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.mkdirSync(path.join(root, 'design', 'slices'), { recursive: true })
  fs.mkdirSync(path.join(root, 'src', 'page'), { recursive: true })
  fs.writeFileSync(path.join(root, 'README.md'), '# plan\noriginal')
  return root
}
const plan = root => planVueGeneration(root, 'src/page', { template: '<div>hello</div>', logic: 'export {}\n' })
const pass = ({ baseline }) => ({ status: 'pass', baseline })

test('生成两个实际文件且界面引用逻辑', async t => {
  const root = setup(t), p = plan(root)
  assert.deepEqual(await applyVueGeneration(p, pass), ['src/page/index.vue', 'src/page/index.ts'])
  assert.match(fs.readFileSync(path.join(root, 'src/page/index.vue'), 'utf8'), /src="\.\/index\.ts"/)
  assert.equal(fs.readFileSync(path.join(root, 'src/page/index.ts'), 'utf8'), 'export {}\n')
})

test('已有业务文件拒绝覆盖并回滚界面', async t => {
  const root = setup(t), file = path.join(root, 'src/page/index.ts')
  fs.writeFileSync(file, 'user logic')
  await assert.rejects(applyVueGeneration(plan(root), pass), /EEXIST/)
  assert.equal(fs.readFileSync(file, 'utf8'), 'user logic')
  assert.equal(fs.existsSync(path.join(root, 'src/page/index.vue')), false)
})

test('检查后规划变化、计划变化或未通过均拒绝', async t => {
  const root = setup(t), p = plan(root)
  await assert.rejects(applyVueGeneration(p, () => ({ status: 'review', baseline: p.planningBaseline })))
  await assert.rejects(applyVueGeneration(p, args => { fs.writeFileSync(path.join(root, 'README.md'), '# changed'); return pass(args) }), /基线已改变/)
  const next = plan(root)
  await assert.rejects(applyVueGeneration(next, args => { next.files[0].content = 'changed'; return pass(args) }), /计划或基线已改变/)
  assert.equal(fs.existsSync(path.join(root, 'src/page/index.vue')), false)
})

test('拒绝路径逃逸、目录链接及没有检查器', async t => {
  const root = setup(t)
  assert.throws(() => planVueGeneration(root, '../escape', { template: '', logic: '' }))
  fs.symlinkSync(os.tmpdir(), path.join(root, 'src', 'link'))
  assert.throws(() => planVueGeneration(root, 'src/link', { template: '', logic: '' }))
  await assert.rejects(applyVueGeneration(plan(root)), /检查不可用/)
})
