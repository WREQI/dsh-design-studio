import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
const exportAnchor = '    exports._test = '
// Expose the private panels and gate hook in memory only, with deferred fetches.
assert.equal(source.split(exportAnchor).length, 2)
const client = source.replace(exportAnchor, `
    function GatePair(props) {
      const check = usePlanningGate({ ...props, inspectCurrentCanvas: true })
      const handoff = usePlanningGate(props)
      return { check, handoff }
    }
    exports.reloadPanels = { PlanningPanel, BenchPanel, GatePair }
` + exportAnchor)

function mount(name, props) {
  const states = [], effects = [], refs = [], memos = [], requests = []
  let si, ei, ri, mi, pending, panel, tree, dirty
  const reader = { scrollTop: 0 }
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState(initial) {
      const i = si++
      if (!(i in states)) states[i] = initial
      return [states[i], value => {
        const next = typeof value === 'function' ? value(states[i]) : value
        if (!Object.is(states[i], next)) { states[i] = next; dirty = true }
      }]
    },
    useRef(initial) { return refs[ri++] ??= { current: initial } },
    useMemo(make, deps) {
      const i = mi++, prev = memos[i]
      if (!prev || deps.some((v, j) => !Object.is(v, prev.deps[j]))) memos[i] = { deps, value: make() }
      return memos[i].value
    },
    useEffect(run, deps) {
      const i = ei++, prev = effects[i]
      if (!prev || deps.length !== prev.deps.length || deps.some((v, j) => !Object.is(v, prev.deps[j]))) {
        pending.push(() => {
          prev?.cleanup?.()
          effects[i] = { deps, cleanup: run() }
        })
      }
    },
  }
  runInNewContext(client, {
    window: { __ModuleLoader__: { load: ({ factory }) => { panel = factory(key => key === 'react' ? react : null).reloadPanels[name] } } },
    // Keep the panel's plain-text fallback; markdown sanitization needs a DOM.
    __DSH_PLANNING_MD__: { htmlForDoc: () => '', htmlForHistory: () => '', renderMarkdown: () => '' },
    fetch: (url, options) => new Promise(resolve => requests.push({ url, method: options.method || 'GET', body: options.body, resolve })),
  })
  function render() {
    for (let n = 0; n < 10; n++) {
      si = ei = ri = mi = 0; pending = []; dirty = false
      tree = panel(props)
      const article = find(tree, node => node.type === 'article')
      if (article?.props.ref) article.props.ref.current = reader
      pending.forEach(commit => commit())
      if (!dirty) return
    }
    assert.fail('Panel did not settle')
  }
  render()
  return {
    reader, render, get tree() { return tree },
    click(label) {
      const button = find(tree, node => node.type === 'button' && (node.props['aria-label'] === label || text(node).trim() === label))
      assert.ok(button && !button.props.disabled, `Expected enabled button: ${label}`)
      button.props.onClick(); render()
    },
    take(...expected) {
      const batch = requests.splice(0)
      assert.deepEqual(batch.map(({ url, method }) => {
        assert.ok(url.startsWith('/dsh-design-studio/api/'))
        return `${method} ${url.slice('/dsh-design-studio/api/'.length)}`
      }).sort(), expected.map(path => `GET ${path}`).sort())
      return Object.fromEntries(batch.map(({ url, resolve }) => [url.slice('/dsh-design-studio/api/'.length), body => resolve({ ok: true, json: async () => body })]))
    },
    takePosts(...expected) {
      const batch = requests.splice(0)
      assert.deepEqual(batch.map(({ url, method, body }) => {
        assert.equal(url, '/dsh-design-studio/api/bench')
        assert.equal(method, 'POST')
        return JSON.parse(body)
      }), expected)
      return batch.map(({ resolve }) => (body, status = 200) => resolve({ ok: status === 200, status, json: async () => body }))
    },
    async flush() { await new Promise(resolve => setImmediate(resolve)); render() },
  }
}

function find(node, predicate) {
  if (Array.isArray(node)) {
    for (const child of node) { const match = find(child, predicate); if (match) return match }
  } else if (node?.type) {
    return predicate(node) ? node : find(node.children, predicate)
  }
}

function text(node) {
  if (Array.isArray(node)) return node.map(text).join(' ')
  if (typeof node === 'string') return node
  return node?.props?.fallback || text(node?.children || '')
}

const t = key => key

test('planning refresh retains search, section, history and scroll while replacing the catalog and document', async () => {
  const nav = { planning: { q: 'release & QA', path: 'docs/plan.md', heading: 'Phase #1', scroll: 0 } }
  const panel = mount('PlanningPanel', { t, sid: 'session A', nav })
  const catalog = 'planning?session=session%20A&q=release%20%26%20QA'
  const doc = 'planning?session=session%20A&path=docs%2Fplan.md&heading=Phase%20%231'
  const history = doc.replace('&heading', '&history=1&heading')
  const fulfill = (batch, version) => {
    batch[catalog]({ ok: true, documents: [{ path: `${version}-catalog.md` }] })
    batch[doc]({ section: { content: `${version} document` } })
  }
  fulfill(panel.take(catalog, doc), 'original')
  await panel.flush()
  panel.click('本地 Git 历史')
  panel.take(history)[history]({ history: [{ commit: '1234567', subject: 'retained history' }] })
  await panel.flush()
  find(panel.tree, node => node.type === 'article').props.onScroll({ currentTarget: { scrollTop: 137 } })

  panel.click('refresh')
  const stale = panel.take(catalog, doc)
  panel.click('refresh')
  const latest = panel.take(catalog, doc)
  assert.match(text(panel.tree), /original document/)
  assert.match(text(panel.tree), /retained history/)
  fulfill(latest, 'latest')
  await panel.flush()
  fulfill(stale, 'stale')
  await panel.flush()

  assert.match(text(panel.tree), /latest-catalog\.md/)
  assert.match(text(panel.tree), /latest document/)
  assert.match(text(panel.tree), /retained history/)
  assert.doesNotMatch(text(panel.tree), /stale/)
  assert.equal(find(panel.tree, node => node.type === 'input').props.value, 'release & QA')
  assert.deepEqual(nav.planning, { q: 'release & QA', path: 'docs/plan.md', heading: 'Phase #1', scroll: 137 })
  assert.equal(panel.reader.scrollTop, 137)
  panel.take()
})

test('bench refresh revalidates the board, open binding and planning links without reopening a closed detail', async () => {
  const props = { t, sid: 'session A', bind: 'screen / first', onBind: value => { props.bind = value } }
  const panel = mount('BenchPanel', props)
  const board = 'bench?session=session%20A'
  const planning = 'planning?session=session%20A'
  const detail = `${board}&binding=screen%20%2F%20first`
  const slice = { id: 'slice-1', kind: 'product' }
  const fulfill = (batch, version) => {
    batch[board]({ ok: true, slices: [slice], board: { now: [{ ...slice, title: `${version} card` }] } })
    batch[planning]({ requirements: [{ id: 'req', sliceIds: [slice.id], source: { path: `${version}.md` } }] })
    batch[detail]?.({ ok: true, slice: { ...slice, title: `${version} detail` }, text: `${version} yaml` })
  }
  fulfill(panel.take(board, planning, detail), 'original')
  await panel.flush()
  panel.click('benchKindP')
  panel.click('benchYamlShow')
  panel.click('refresh')
  const stale = panel.take(board, planning, detail)
  panel.click('refresh')
  const latest = panel.take(board, planning, detail)
  assert.match(text(panel.tree), /original card/)
  assert.match(text(panel.tree), /original yaml/)
  fulfill(latest, 'latest')
  await panel.flush()
  fulfill(stale, 'stale')
  await panel.flush()
  for (const value of ['latest card', 'latest detail', 'latest yaml', 'latest.md']) assert.ok(text(panel.tree).includes(value), value)
  assert.doesNotMatch(text(panel.tree), /stale/)
  assert.equal(find(panel.tree, node => node.type === 'button' && text(node) === 'benchKindP').props['aria-pressed'], true)

  panel.click('refresh')
  const inFlight = panel.take(board, planning, detail)
  panel.click('close')
  fulfill(inFlight, 'closed')
  await panel.flush()
  assert.doesNotMatch(text(panel.tree), /closed detail/)
  panel.click('refresh')
  fulfill(panel.take(board, planning), 'next')
  await panel.flush()
  assert.match(text(panel.tree), /next card/)
  assert.match(text(panel.tree), /benchNone/)
  panel.take()
})

test('bench filters use the pending card kind rather than the previous detail', async () => {
  const panel = mount('BenchPanel', { t, sid: 'session A' })
  const board = 'bench?session=session%20A'
  const planning = 'planning?session=session%20A'
  const product = { id: 'product', kind: 'product', title: 'Product card' }
  const tech = { id: 'tech', kind: 'tech', title: 'Tech card' }
  const detail = (slice, title) => ({ ok: true, slice: { ...slice, title } })
  const initial = panel.take(board, planning)
  initial[board]({ ok: true, slices: [product, tech], board: { now: [product, tech] } })
  initial[planning]({ requirements: [] })
  await panel.flush()

  panel.click('Product card benchKindP benchNow')
  panel.take(`${board}&id=product`)[`${board}&id=product`](detail(product, 'Product detail'))
  await panel.flush()
  assert.match(text(panel.tree), /Product detail/)

  panel.click('Tech card benchKindT benchNow')
  const cancelled = panel.take(`${board}&id=tech`)[`${board}&id=tech`]
  assert.doesNotMatch(text(panel.tree), /Product detail/)
  panel.click('benchKindP')
  cancelled(detail(tech, 'Cancelled Tech detail'))
  await panel.flush()
  assert.doesNotMatch(text(panel.tree), /Cancelled Tech detail/)
  panel.click('refresh')
  const refresh = panel.take(board, planning)
  refresh[board]({ ok: true, slices: [product, tech], board: { now: [product, tech] } })
  refresh[planning]({ requirements: [] })
  await panel.flush()

  panel.click('benchAll')
  panel.click('Tech card benchKindT benchNow')
  const matching = panel.take(`${board}&id=tech`)[`${board}&id=tech`]
  panel.click('benchKindT')
  matching(detail(tech, 'Matching Tech detail'))
  await panel.flush()
  assert.match(text(panel.tree), /Matching Tech detail/)
})

test('canvas and handoff gates publish independent same-scope results and ignore superseded responses', async () => {
  const screens = ['checkout.html']
  const props = { sid: 'session A', site: 'design A', fileTarget: true }
  const panel = mount('GatePair', props)
  const handoff = { session: props.sid, screens }
  const canvas = { ...handoff, inspectCurrentCanvas: true }

  panel.tree.check.run(screens)
  panel.tree.handoff.run(screens)
  panel.tree.check.run(screens)
  const [staleCheck, handoffPass, currentCheck] = panel.takePosts(canvas, handoff, canvas)
  panel.render()
  assert.equal(panel.tree.check.gate.running, true)
  assert.equal(panel.tree.handoff.gate.running, true)
  currentCheck({ status: 'review', reviews: [{ code: 'checkout-cta' }] })
  await panel.flush()
  assert.equal(panel.tree.check.gate.reviews[0].code, 'checkout-cta')
  assert.equal(panel.tree.handoff.gate.running, true)
  handoffPass({ status: 'pass', ok: true, root: '/product' })
  staleCheck({ error: 'obsolete check' }, 500)
  await panel.flush()
  assert.equal(panel.tree.check.gate.status, 'review')
  assert.equal(panel.tree.handoff.gate.status, 'pass')
  assert.equal(panel.tree.handoff.gate.root, '/product')

  panel.tree.check.run(screens)
  panel.tree.handoff.run(screens)
  const [abandonedCheck, abandonedHandoff] = panel.takePosts(canvas, handoff)
  panel.tree.handoff.reset()
  panel.render()
  abandonedHandoff({ status: 'pass', ok: true })
  await panel.flush()
  assert.equal(panel.tree.handoff.gate, null)
  assert.equal(panel.tree.check.gate.running, true)

  props.site = 'design B'
  panel.render()
  assert.equal(panel.tree.check.gate, null)
  abandonedCheck({ status: 'pass', ok: true })
  await panel.flush()
  assert.equal(panel.tree.check.gate, null)
  props.site = 'design A'
  panel.render()
  assert.equal(panel.tree.check.gate, null)
  assert.equal(panel.tree.handoff.gate, null)
})
