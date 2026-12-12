import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { productBenchRoute } from '../lib/product-bench/routes.js'
import { stringifyYaml } from '../lib/product-bench/yaml-lite.js'

test('product bench inspects only the explicitly selected current canvas safely', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-current-canvas-'))
  const root = path.join(tmp, 'project')
  const productDir = path.join(root, 'design', 'slices', 'product')
  fs.mkdirSync(productDir, { recursive: true })

  const slices = [
    { id: 'feat.checkout', kind: 'product', title: '结账页', screen: 'checkout', forbid: ['禁止结算'] },
    { id: 'feat.second', kind: 'product', title: '第二屏', screen: 'second' },
    { id: 'feat.missing', kind: 'product', title: '缺失屏', screen: 'missing' },
    { id: 'feat.draft', kind: 'product', title: '未保存屏', screen: 'draft' },
    { id: 'feat.outside', kind: 'product', title: '外部屏', screen: 'outside' },
    { id: 'feat.oversized', kind: 'product', title: '超大屏', screen: 'oversized' },
  ]
  for (const slice of slices) {
    fs.writeFileSync(path.join(productDir, `${slice.id}.yaml`), stringifyYaml(slice))
  }
  fs.writeFileSync(path.join(root, 'design', 'planning.json'), JSON.stringify({
    version: 1,
    documents: [],
    requirements: [],
  }))

  const checkoutHtml = '<main><button>立即结算</button></main>'
  const secondHtml = '<main><a href="/pay">Checkout</a></main>'
  fs.writeFileSync(path.join(root, 'checkout.html'), checkoutHtml)
  fs.writeFileSync(path.join(root, 'second.html'), secondHtml)
  fs.writeFileSync(path.join(root, 'oversized.html'), 'x'.repeat(512 * 1024 + 1))
  const outsideFile = path.join(tmp, 'outside.html')
  fs.writeFileSync(outsideFile, '<button>Checkout</button>')
  fs.symlinkSync(outsideFile, path.join(root, 'outside.html'))

  const tracker = {
    stateOf(session) {
      assert.equal(session, 'test-session')
      return {
        target: { kind: 'file', root },
        screens: ['checkout.html', 'second.html', 'missing.html', 'oversized.html', 'outside.html'],
      }
    },
    cwdOf() { return root },
  }
  const route = productBenchRoute({
    admit: () => true,
    tracker,
    readBody: async req => req.body,
  })

  async function post(body) {
    const res = {
      headers: {},
      writeHead(code, headers) {
        this.code = code
        this.headers = headers
      },
      end(data) {
        this.body = JSON.parse(Buffer.from(data).toString('utf8'))
      },
    }
    await route({
      method: 'POST',
      url: '/bench?session=test-session',
      body: { session: 'test-session', ...body },
    }, res)
    assert.equal(res.code, 200)
    return res.body
  }

  const originalReadFileSync = fs.readFileSync
  const canvasReads = []
  fs.readFileSync = function (file, ...args) {
    if (typeof file === 'string' && /\.html?$/i.test(file)) canvasReads.push(path.resolve(file))
    return originalReadFileSync.call(this, file, ...args)
  }

  try {
    const withoutOptIn = await post({ screens: ['checkout.html'], inspectCurrentCanvas: false })
    assert.equal(withoutOptIn.status, 'pass')
    assert.equal(canvasReads.length, 0, 'opt-out must not read a current canvas')

    canvasReads.length = 0
    const inspected = await post({ screens: ['checkout.html'], inspectCurrentCanvas: true })
    assert.equal(inspected.status, 'review')
    assert.deepEqual(
      inspected.reviews.filter(review => review.code === 'checkout-cta').map(({ screen, slice }) => ({ screen, slice })),
      [{ screen: 'checkout.html', slice: 'feat.checkout' }],
      'checkout evidence should identify the selected screen and prohibiting slice',
    )
    assert.match(inspected.reviews.find(review => review.code === 'checkout-cta').message, /立即结算/)
    assert.deepEqual(canvasReads, [fs.realpathSync(path.join(root, 'checkout.html'))], 'only the selected canvas key should be read')
    assert.equal(canvasReads.includes(fs.realpathSync(path.join(root, 'second.html'))), false, 'the second screen must remain unaffected')

    for (const scope of [{ screen: ' checkout.html ' }, { screens: 'checkout.html' }]) {
      canvasReads.length = 0
      const scalar = await post({ ...scope, inspectCurrentCanvas: true })
      assert.deepEqual(scalar, inspected)
      assert.deepEqual(canvasReads, [fs.realpathSync(path.join(root, 'checkout.html'))])
    }

    for (const scope of [{}, { screens: [] }, { screen: '  ' }, { screens: ['checkout.html', 'second.html'] }]) {
      canvasReads.length = 0
      const skipped = await post({ ...scope, inspectCurrentCanvas: true })
      assert.equal(skipped.status, 'review')
      assert.equal(skipped.statusLabel, '待复核')
      assert.equal(skipped.ok, false)
      assert.equal(skipped.writable, false)
      assert.deepEqual(skipped.generation, { status: 'review', statusLabel: '待复核', ok: false, writable: false })
      assert.ok(skipped.reviews.some(review => review.code === 'canvas-scope'))
      assert.deepEqual(canvasReads, [])
    }

    const multiWithoutOptIn = await post({ screens: ['checkout.html', 'second.html'] })
    assert.equal(multiWithoutOptIn.status, 'pass')
    assert.equal(multiWithoutOptIn.generation.writable, true)
    assert.deepEqual(canvasReads, [])

    for (const screens of [[null], ['unknown.html', 'second.html']]) {
      const blocked = await post({ screens, inspectCurrentCanvas: true })
      assert.equal(blocked.status, 'blocked', 'scope review must not downgrade a planning blocker')
      assert.equal(blocked.generation.status, 'block')
      assert.ok(blocked.failures.some(failure => failure.code === 'no-screen'))
      assert.ok(blocked.reviews.some(review => review.code === 'canvas-scope'))
      assert.deepEqual(canvasReads, [])
    }

    for (const screen of ['missing.html', 'draft.html']) {
      const unreadable = await post({ screens: [screen], inspectCurrentCanvas: true })
      assert.equal(unreadable.status, 'review', `${screen} should require review`)
      assert.ok(unreadable.reviews.some(review => review.code === 'canvas-unreadable' && review.screen === screen))
    }

    for (const screen of ['outside.html', 'oversized.html']) {
      const refused = await post({ screens: [screen], inspectCurrentCanvas: true })
      assert.equal(refused.status, 'review', `${screen} should require review`)
      assert.ok(refused.reviews.some(review => review.code === 'canvas-unreadable' && review.screen === screen))
      assert.equal(refused.reviews.some(review => review.code === 'checkout-cta'), false)
    }
  } finally {
    fs.readFileSync = originalReadFileSync
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
