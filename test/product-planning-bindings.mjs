import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadBindings, resolveBindings, resolveBinding } from '../lib/product-bench/bindings.js'
import { checkIntent } from '../lib/product-bench/check.js'

const slices = [
  { id: 'product.one', kind: 'product', bindings: ['submit'] },
  { id: 'business.one', kind: 'business', bindings: ['submit'] },
  { id: 'tech.one', kind: 'tech', bindings: [] },
]

test('legacy and multiple bindings retain all linked rules and report missing ones', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'planning-bindings-'))
  try {
    fs.mkdirSync(path.join(root, 'design'))
    fs.writeFileSync(path.join(root, 'design', 'bindings.json'), JSON.stringify({ submit: ['product.one', 'tech.one', 'missing.rule'], legacy: { id: 'business.one' } }))
    const loaded = loadBindings(root)
    assert.equal(loaded.ok, true)
    assert.equal(resolveBinding(loaded.map, slices, 'legacy').id, 'business.one')
    assert.deepEqual(resolveBindings(loaded.map, slices, 'submit').map((s) => s.id), ['product.one', 'tech.one', 'missing.rule', 'business.one'])
    const result = checkIntent({ root, slices, errors: [] }, { bindings: ['submit'] })
    assert.equal(result.ok, false)
    assert.ok(result.failures.some((item) => item.id === 'missing.rule'))
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
