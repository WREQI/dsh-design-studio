/**
 * 只读四列看板：现在改 / 卡在哪 / 已通 / 禁边。不提供编辑。
 */

function card(slice, extra = {}) {
  return {
    id: slice.id,
    kind: slice.kind,
    title: slice.title,
    screen: slice.screen || '',
    status: slice.status || '',
    bindings: slice.bindings || [],
    blocked_by: slice.blocked_by || [],
    ...extra,
  }
}

export function boardOf(slices) {
  const now = []
  const blocked = []
  const done = []
  const forbid = []
  const seenForbid = new Set()
  for (const s of slices || []) {
    if (s.status === 'now') now.push(card(s))
    else if (s.status === 'blocked' || (s.blocked_by && s.blocked_by.length)) blocked.push(card(s))
    else if (s.status === 'done') done.push(card(s))
    for (const f of s.forbid || []) {
      const key = f
      if (seenForbid.has(key)) continue
      seenForbid.add(key)
      forbid.push({ id: s.id, title: f, kind: 'forbid', screen: s.screen || '', source: s.id })
    }
  }
  return { now, blocked, done, forbid }
}

export function boardSummary(board, lang = 'zh') {
  const b = board || { now: [], blocked: [], done: [], forbid: [] }
  const zh = lang !== 'en'
  const n = (k) => (b[k] && b[k].length) || 0
  if (zh) {
    const now = b.now.map((x) => x.title).slice(0, 5).join('、') || '无'
    const stuck = b.blocked.map((x) => x.title).slice(0, 5).join('、') || '无'
    return `〔产品看板〕现在改 ${n('now')}（${now}）；卡在哪 ${n('blocked')}（${stuck}）；已通 ${n('done')}；禁边 ${n('forbid')}。开工前先跑 check_product_bench，点绑定打开切片，不要踩禁边。`
  }
  return `[Product board] now ${n('now')}; blocked ${n('blocked')}; done ${n('done')}; forbidden ${n('forbid')}. Run check_product_bench before editing.`
}
