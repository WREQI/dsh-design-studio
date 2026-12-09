import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { loadPlanning } from './product-planning/index.js'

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

export function planVueGeneration(projectRoot, directory, { template, logic, screens, bindings, actions }) {
  const root = fs.realpathSync(projectRoot)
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