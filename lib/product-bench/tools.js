import { specToJsonSchema, studio, toolSession } from '../tools/shared.js'
import { loadBench } from './loader.js'
import { benchCheckResponse } from './check.js'
import { boardOf, boardSummary } from './board.js'
import { openSlice } from './open-slice.js'

function startOf(id) {
  try {
    const t = studio.tracker.stateOf(id).target
    if (t && t.kind === 'file' && t.root) return t.root
  } catch { /* */ }
  try { return studio.tracker.cwdOf(id) || '' } catch { return '' }
}

export const checkProductTool = {
  name: 'check_product_bench',
  description:
    '开工前检查产品规则图：屏是否入图、新绑定是否落在已有边上、要写的文件是否在保护清单外、是否踩禁边。返回 {ok, failures} 和只读四列看板。有 design/slices 的项目再调。',
  parameters: specToJsonSchema({
    screens: { type: 'array', items: { type: 'string' }, description: '准备改的屏名' },
    bindings: { type: 'array', items: { type: 'string' }, description: '新按钮 / 跳转 / 表单绑定名' },
    files: { type: 'array', items: { type: 'string' }, description: '准备覆盖的文件（相对产品根）' },
    actions: { type: 'array', items: { type: 'string' }, description: '准备做的动作，用来对禁边' },
  }),
  output: {
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: { text: { type: 'string' } },
      required: ['text'],
    },
    render: (_args, value) => [{ type: 'text', text: value.text }],
  },
  async execute(args, exec) {
    const id = toolSession(exec, '查产品规则图')
    const a = args || {}
    const start = startOf(id)
    const bench = loadBench(start)
    const r = benchCheckResponse(bench, {
      screens: a.screens,
      bindings: a.bindings,
      files: a.files,
      actions: a.actions,
    })
    const board = boardOf(bench.slices)
    const lines = [boardSummary(board)]
    if (r.ok) lines.push(`${r.statusLabel}：屏在图里、绑定有边、文件不在保护清单、没踩禁边。`)
    else {
      lines.push(`检查结果：${r.statusLabel}。`)
      for (const f of [...r.failures, ...r.reviews]) lines.push(`- ${f.message}`)
    }
    return { text: lines.join('\n') }
  },
}

export const openSliceTool = {
  name: 'open_product_slice',
  description:
    '按绑定名或切片 id 打开产品 / 商业 / 技术切片正文和最近 git 历史。找不到回「未入图」。有 design/slices 的项目再调。',
  parameters: specToJsonSchema({
    binding: { type: 'string', description: '绑定名，如 form.submit' },
    id: { type: 'string', description: '切片 id' },
  }),
  output: {
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: { text: { type: 'string' } },
      required: ['text'],
    },
    render: (_args, value) => [{ type: 'text', text: value.text }],
  },
  async execute(args, exec) {
    const sid = toolSession(exec, '打开切片')
    const a = args || {}
    const opened = openSlice(startOf(sid), { binding: a.binding, id: a.id })
    if (!opened.ok) return { text: opened.message || '未入图。' }
    const s = opened.slice
    const hist = (opened.history || []).map((h) => `- ${h.hash} ${h.date} ${h.subject}`).join('\n')
    const lines = [
      `〔切片〕${s.kind} ${s.id}　${s.title}`,
      s.screen ? `屏：${s.screen}` : '',
      s.bindings && s.bindings.length ? `绑定：${s.bindings.join('、')}` : '',
      s.forbid && s.forbid.length ? `禁边：${s.forbid.join('、')}` : '',
      `文件：${opened.path}`,
      hist ? `最近提交：\n${hist}` : '没有 git 历史。',
      '',
      opened.text || '（空切片）',
    ].filter(Boolean)
    return { text: lines.join('\n') }
  },
}
