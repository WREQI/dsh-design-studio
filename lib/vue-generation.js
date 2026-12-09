import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { loadPlanning } from './product-planning/index.js'
import { loadBench } from './product-bench/loader.js'
import { checkForGeneration } from './product-bench/check.js'
import { assertGenerationDirectory } from './generation-dest.js'

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')

function resolveTarget(root, rel) {
  if (typeof rel !== 'string' || !rel || rel.includes('\\') || path.posix.isAbsolute(rel) || rel.split('/').some(x => !x || x === '.' || x === '..')) throw new Error('非法目标路径')
  let current = root
  const parts = rel.split('/')
  for (const part of parts.slice(0, -1)) {
    current = path.join(current, part)
    const stat = fs.lstatSync(current)
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('目标目录不安全')
  }
  return path.join(current, parts.at(-1))
}

function planningState(root) {
  const planning = loadPlanning(root)
  if (!planning.ok) throw new Error('规划不可用')
  return { baseline: digest({ documents: planning.documents, requirements: planning.requirements, issues: planning.issues }), issues: planning.issues }
}

function normalizeCheckResult(result) {
  const failures = result?.failures || []
  const reviews = result?.reviews || []
  let status = result?.status === 'block' ? 'blocked' : result?.status
  if (!status || (status !== 'pass' && status !== 'blocked' && status !== 'review')) {
    status = failures.length ? 'blocked' : reviews.length ? 'review' : 'pass'
  }
  if (result?.ok === false && status === 'pass' && failures.length) status = 'blocked'
  return { ...result, status, ok: status === 'pass', failures, reviews }
}

function assertPlan(plan) {
  const { root, files, planningBaseline } = plan
  if (!root || !planningBaseline || !Array.isArray(files) || files.length !== 2) throw new Error('生成计划无效')
  if (!files[0].path.endsWith('/index.vue') || files[1].path !== files[0].path.replace(/index\.vue$/, 'index.ts')) throw new Error('生成计划无效')
  for (const file of files) resolveTarget(root, file.path)
}

function writePairExclusive(root, files) {
  const dests = files.map(f => ({ rel: f.path, abs: resolveTarget(root, f.path), content: f.content }))
  for (const { abs } of dests) {
    if (fs.existsSync(abs)) {
      const err = new Error(`目标已存在，拒绝覆盖：${path.basename(abs)}`)
      err.code = 'EEXIST'
      throw err
    }
  }
  const parent = path.dirname(dests[0].abs)
  const staging = fs.mkdtempSync(path.join(parent, `.dsh-gen-${randomBytes(4).toString('hex')}-`))
  const lockPath = path.join(parent, '.dsh-vue-gen.lock')
  let lockFd
  const staged = []
  try {
    lockFd = fs.openSync(lockPath, 'wx')
    for (const d of dests) {
      const tmp = path.join(staging, path.basename(d.abs))
      const fd = fs.openSync(tmp, 'wx', 0o644)
      try { fs.writeFileSync(fd, d.content) } finally { fs.closeSync(fd) }
      staged.push({ tmp, ...d })
    }
    const committed = []
    try {
      for (const s of staged) {
        fs.renameSync(s.tmp, s.abs)
        committed.push(s.abs)
      }
    } catch (error) {
      for (const abs of committed.reverse()) {
        try { fs.unlinkSync(abs) } catch { /* best effort */ }
      }
      throw error
    }
    return dests.map(d => d.rel)
  } finally {
    if (lockFd !== undefined) {
      try { fs.closeSync(lockFd) } catch { /* */ }
      try { fs.unlinkSync(lockPath) } catch { /* */ }
    }
    fs.rmSync(staging, { recursive: true, force: true })
  }
}

export function planVueGeneration(projectRoot, directory, { template, logic, screens, bindings, actions, designRoot } = {}) {
  const root = fs.realpathSync(projectRoot)
  assertGenerationDirectory(root, directory, designRoot ? fs.realpathSync(designRoot) : '')
  if (typeof template !== 'string' || typeof logic !== 'string') throw new Error('缺少生成内容')
  if (![screens, bindings, actions].every(items => Array.isArray(items) && items.every(item => typeof item === 'string'))) throw new Error('缺少完整检查上下文')
  const files = [
    { path: `${directory}/index.vue`, content: `<template>\n${template}\n</template>\n\n<script setup lang="ts" src="./index.ts"></script>\n` },
    { path: `${directory}/index.ts`, content: logic },
  ]
  for (const file of files) resolveTarget(root, file.path)
  const planning = planningState(root)
  return { root, files, screens: [...screens], bindings: [...bindings], actions: [...actions], planningBaseline: planning.baseline, planningIssues: planning.issues }
}

export async function checkVueGeneration(plan, checkChange) {
  if (typeof checkChange !== 'function') throw new Error('三态检查不可用')
  assertPlan(plan)
  const snapshot = digest(plan)
  const planning = planningState(plan.root)
  if (planning.baseline !== plan.planningBaseline) throw new Error('规划基线已改变')
  const raw = await checkChange({
    projectRoot: plan.root,
    files: plan.files.map(f => f.path),
    screens: [...plan.screens],
    bindings: [...plan.bindings],
    actions: [...plan.actions],
    baseline: planning.baseline,
  })
  if (digest(plan) !== snapshot || planningState(plan.root).baseline !== planning.baseline) throw new Error('检查后计划或基线已改变')
  const result = normalizeCheckResult(raw)
  return { ...result, planningIssues: planning.issues }
}

export async function applyVueGeneration(plan, checkChange) {
  if (typeof checkChange !== 'function') throw new Error('三态检查不可用')
  assertPlan(plan)
  const check = await checkVueGeneration(plan, checkChange)
  if (check.status === 'blocked') {
    const why = check.failures?.map(f => f.message).filter(Boolean).join('；') || '检查未通过（blocked）'
    const err = new Error(why)
    err.code = 'CHECK_BLOCKED'
    err.check = check
    throw err
  }
  if (check.status === 'review') {
    const err = new Error(check.reviews?.map(r => r.message).filter(Boolean).join('；') || '检查待复核（review）')
    err.code = 'CHECK_REVIEW'
    err.check = check
    throw err
  }
  if (!check.ok || check.status !== 'pass') {
    const err = new Error('检查未通过')
    err.code = 'CHECK_FAILED'
    err.check = check
    throw err
  }
  const written = writePairExclusive(plan.root, plan.files)
  return { written, check }
}

function json(res, code, body) {
  const buf = Buffer.from(JSON.stringify(body))
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': buf.length, 'Cache-Control': 'no-store' })
  res.end(buf)
}

function sessionTarget(tracker, session) {
  if (!tracker || !session) return null
  try { return tracker.stateOf(session).target || null } catch { return null }
}

function sessionRoot(tracker, session) {
  const t = sessionTarget(tracker, session)
  if (t?.kind === 'file' && t.root) return t.root
  try { return tracker.cwdOf(session) || '' } catch { return '' }
}

function sessionDesignRoot(tracker, session, productRoot) {
  const t = sessionTarget(tracker, session)
  if (t?.kind !== 'file' || !t.root) return ''
  try {
    const dr = fs.realpathSync(t.root)
    if (productRoot && dr === productRoot) return ''
    return dr
  } catch { return '' }
}

function generationGate(bench) {
  return args => checkForGeneration(bench, {
    screens: args.screens,
    bindings: args.bindings,
    files: args.files,
    actions: args.actions,
  })
}

/** POST：转代码经规划三态，仅 pass 写盘 */
export function vueGenerationRoute({ admit, tracker, readBody }) {
  return async function vueGenRoute(req, res) {
    if (!admit(req, res)) return
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body
    try { body = await readBody(req) } catch (e) { return json(res, 400, { error: e.message }) }
    const session = String(body.session || '')
    let root = typeof body.root === 'string' && body.root.trim() ? body.root.trim() : sessionRoot(tracker, session)
    if (!root) return json(res, 400, { ok: false, error: '未找到产品根目录' })
    try { root = fs.realpathSync(root) } catch (e) { return json(res, 400, { ok: false, error: e.message }) }
    const directory = typeof body.directory === 'string' ? body.directory.trim() : ''
    if (!directory) return json(res, 400, { ok: false, error: '缺少 directory' })
    let designRoot = ''
    try { designRoot = sessionDesignRoot(tracker, session, root) } catch { /* */ }
    const opts = {
      designRoot,
      template: body.template,
      logic: body.logic,
      screens: body.screens,
      bindings: body.bindings,
      actions: body.actions,
    }
    const mode = body.mode === 'check' ? 'check' : 'apply'
    try {
      const plan = planVueGeneration(root, directory, opts)
      const gate = generationGate(loadBench(root))
      if (mode === 'check') {
        const check = await checkVueGeneration(plan, gate)
        return json(res, 200, { ok: check.ok, status: check.status, check, written: [] })
      }
      const { written, check } = await applyVueGeneration(plan, gate)
      return json(res, 200, { ok: true, status: check.status, check, written })
    } catch (e) {
      if (e.check) {
        return json(res, 200, { ok: false, status: e.check.status, error: e.message, check: e.check, written: [] })
      }
      if (e.code === 'EEXIST') {
        return json(res, 200, { ok: false, status: 'blocked', error: e.message, written: [] })
      }
      return json(res, 400, { ok: false, error: e.message })
    }
  }
}

