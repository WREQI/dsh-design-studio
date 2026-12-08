/**
 * 产品工作台契约（schema / 装载 / 绑定 / YAML 子集）
 *   node test/product-bench-schema.mjs
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseYaml, stringifyYaml } from '../lib/product-bench/yaml-lite.js'
import { validateSlice, KINDS } from '../lib/product-bench/schema.js'
import { loadSlices } from '../lib/product-bench/loader.js'
import { loadBindings, resolveBinding } from '../lib/product-bench/bindings.js'

let pass = 0
let fail = 0
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`✓ ${name}`) } else { fail++; console.log(`✗ ${name} ${extra}`) }
}

const y = parseYaml(`# 注释
id: feat.checkout.submit
kind: product
title: 结账提交
screen: checkout
bindings:
  - form.phone
  - form.submit
forbid:
  - 代买
accept:
  - 能收到表单
status: now
depends:
  - feat.checkout.fields
`)
check('YAML：映射、列表、注释', y.id === 'feat.checkout.submit' && y.kind === 'product' && y.bindings[1] === 'form.submit' && y.forbid[0] === '代买' && y.status === 'now')
check('YAML：stringify 再 parse', parseYaml(stringifyYaml(y)).title === '结账提交' && parseYaml(stringifyYaml(y)).bindings.length === 2)
const empty = parseYaml('id: feat.x\nbindings: []\ndepends: []\n')
check('YAML：空列表 []', Array.isArray(empty.bindings) && empty.bindings.length === 0 && Array.isArray(empty.depends) && empty.depends.length === 0)
check('YAML：空列表 stringify 再 parse', parseYaml(stringifyYaml({ bindings: [], depends: [] })).bindings.length === 0)

const bad = validateSlice({ id: 'G1', kind: 'page', title: '' })
check('schema：非法 id / kind / 空 title 失败', !bad.ok && bad.errors.length >= 3)

const good = validateSlice({ id: 'feat.checkout.submit', kind: 'product', title: '结账提交', screen: 'checkout', bindings: ['form.submit'] })
check('schema：合法切片', good.ok && good.slice.bindings[0] === 'form.submit' && KINDS.includes(good.slice.kind))

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-schema-'))
const root = tmp
fs.mkdirSync(path.join(root, 'design', 'slices', 'product'), { recursive: true })
fs.mkdirSync(path.join(root, 'design', 'slices', 'business'), { recursive: true })
fs.writeFileSync(path.join(root, 'design', 'slices', 'product', 'feat.checkout.submit.yaml'), stringifyYaml({
  id: 'feat.checkout.submit',
  kind: 'product',
  title: '结账提交',
  screen: 'checkout',
  bindings: ['form.submit'],
  status: 'now',
}))
fs.writeFileSync(path.join(root, 'design', 'slices', 'business', 'biz.ledger.yaml'), stringifyYaml({
  id: 'biz.ledger',
  kind: 'business',
  title: '账本规则',
  forbid: ['卖广告位'],
  status: 'done',
}))
fs.writeFileSync(path.join(root, 'design', 'bindings.json'), JSON.stringify({ 'form.submit': 'feat.checkout.submit', 'form.phone': 'feat.checkout.submit' }))

const pack = loadSlices(root)
check('装载：两份切片', pack.ok && pack.slices.length === 2, pack.errors.join(';'))
const b = loadBindings(root)
check('绑定：form.submit 落到切片', b.ok && b.map['form.submit'] === 'feat.checkout.submit')
const r = resolveBinding(b.map, pack.slices, 'form.submit')
check('绑定解析：拿到 title', r && r.title === '结账提交')
const miss = resolveBinding(b.map, pack.slices, 'form.ghost')
check('绑定：未入图', miss == null)

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
