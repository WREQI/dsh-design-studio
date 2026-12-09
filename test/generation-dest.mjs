import test from 'node:test'
import assert from 'node:assert/strict'
import { generationDestRejected, generationDirectoryRejected } from '../lib/generation-dest.js'

test('generationDestRejected 与面板 genDestRejected 一致', () => {
  assert.equal(generationDestRejected('/design', '/design/out'), 'design')
  assert.equal(generationDestRejected('/canvas', '/canvas/page'), 'design')
  assert.equal(generationDestRejected('', '/foo/Phase1-DCD/bar'), 'phase1-dcd')
  assert.equal(generationDestRejected('/canvas', '/other'), '')
})

test('generationDirectoryRejected 拦产品 design 元数据目录', () => {
  assert.equal(generationDirectoryRejected('/product', 'design/slices/x'), 'design-meta')
  assert.equal(generationDirectoryRejected('/product', 'src/page'), '')
  assert.equal(generationDirectoryRejected('/product', 'x/phase1-dcd/y'), 'phase1-dcd')
})