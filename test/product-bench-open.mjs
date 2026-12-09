/**
 * 点绑定打开切片 + git 历史
 *   node test/product-bench-open.mjs
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { stringifyYaml } from '../lib/product-bench/yaml-lite.js'
import { openSlice } from '../lib/product-bench/open-slice.js'

let pass = 0
let fail = 0
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`✓ ${name}`) } else { fail++; console.log(`✗ ${name} ${extra}`) }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-open-'))
const file = path.join(tmp, 'design', 'slices', 'product', 'feat.checkout.yaml')
fs.mkdirSync(path.dirname(file), { recursive: true })
const body = stringifyYaml({
  id: 'feat.checkout', kind: 'product', title: '结账提交',
  screen: 'checkout', bindings: ['form.submit'],
  accept: ['能收到表单'],
})
fs.writeFileSync(file, body)
fs.writeFileSync(path.join(tmp, 'design', 'bindings.json'), JSON.stringify({ 'form.submit': 'feat.checkout' }))

execFileSync('git', ['init', '-q'], { cwd: tmp })
execFileSync('git', ['-c', 'user.email=t@t.test', '-c', 'user.name=t', 'add', '.'], { cwd: tmp })
execFileSync('git', ['-c', 'user.email=t@t.test', '-c', 'user.name=t', 'commit', '-q', '-m', 'add checkout slice'], { cwd: tmp })

{
  const r = openSlice(tmp, { binding: 'form.submit' })
  check('绑定打开切片', r.ok && r.slice.id === 'feat.checkout' && r.text.includes('结账提交'))
  check('带 git 历史', r.history && r.history.length >= 1 && r.history[0].subject.includes('checkout'))
}

{
  const r = openSlice(tmp, { id: 'feat.checkout' })
  check('按 id 打开', r.ok && r.path.includes('feat.checkout.yaml'))
}

{
  const r = openSlice(tmp, { binding: 'form.ghost' })
  check('未入图', !r.ok && r.reason === '未入图' && r.message.includes('未入图'))
}

{
  const client = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
  check('选中元素把绑定交给独立详情', client.includes("setCanvasSliceBind(payload.bind || '')") && client.includes('h(CanvasSliceDetail, { t, sid, binding: canvasSliceBind'))
  check('详情展示原文、历史和未入图', client.includes("h('pre', { key: 'text' }, result.text || '')") && client.includes('result.history.slice(0, 8)') && client.includes("result.message || t('benchMiss')"))
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
