import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { loadPlanning } from './product-planning/index.js'

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')

function target(root, rel) {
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

function planningBaseline(root) {
  const planning = loadPlanning(root)
  if (!planning.ok) throw new Error('规划不可用')
  return digest({ documents: planning.documents, requirements: planning.requirements, issues: planning.issues })
}

export function planVueGeneration(projectRoot, directory, { template, logic }) {
  const root = fs.realpathSync(projectRoot)
  if (typeof template !== 'string' || typeof logic !== 'string') throw new Error('缺少生成内容')
  const files = [
    { path: `${directory}/index.vue`, content: `<template>\n${template}\n</template>\n\n<script setup lang="ts" src="./index.ts"></script>\n` },
    { path: `${directory}/index.ts`, content: logic },
  ]
  for (const file of files) target(root, file.path)
  return { root, files, planningBaseline: planningBaseline(root) }
}

export async function applyVueGeneration(plan, checkChange) {
  if (typeof checkChange !== 'function') throw new Error('三态检查不可用')
  const { root, files, planningBaseline: baseline } = plan
  if (!Array.isArray(files) || files.length !== 2 || !files[0].path.endsWith('/index.vue') || files[1].path !== files[0].path.replace(/index\.vue$/, 'index.ts')) throw new Error('生成计划无效')
  const snapshot = digest(plan)
  if (planningBaseline(root) !== baseline) throw new Error('规划基线已改变')
  const result = await checkChange({ projectRoot: root, files: files.map(f => f.path), baseline })
  if (result?.status !== 'pass' || result.baseline !== baseline) throw new Error('检查未通过或基线不匹配')
  if (digest(plan) !== snapshot || planningBaseline(root) !== baseline) throw new Error('检查后计划或基线已改变')
  const created = []
  try {
    for (const file of files) {
      const dest = target(root, file.path)
      const fd = fs.openSync(dest, 'wx', 0o644)
      const stat = fs.fstatSync(fd)
      created.push({ dest, dev: stat.dev, ino: stat.ino })
      try { fs.writeFileSync(fd, file.content) } finally { fs.closeSync(fd) }
    }
  } catch (error) {
    const failed = []
    for (const entry of created.reverse()) {
      try {
        const stat = fs.lstatSync(entry.dest)
        if (stat.dev !== entry.dev || stat.ino !== entry.ino) { failed.push(entry.dest); continue }
        fs.unlinkSync(entry.dest)
      } catch (e) { if (e.code !== 'ENOENT') failed.push(entry.dest) }
    }
    if (failed.length) throw new AggregateError([error], `回滚失败：${failed.join(', ')}`)
    throw error
  }
  return files.map(f => f.path)
}
