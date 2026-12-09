import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { loadPlanning } from './product-planning/index.js'

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')

function target(root, rel) {
  if (typeof rel !== 'string' || !rel || rel.includes('\\') || path.posix.isAbsolute(rel) || rel.split('/').some(x => !x || x === '.' || x === '..')) throw new Error('非法目标路径')
  let current = root
  for (const part of rel.split('/').slice(0, -1)) {
    current = path.join(current, part)
    const stat = fs.lstatSync(current)
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('目标目录不安全')
  }
}

function planningState(root) {
  const planning = loadPlanning(root)
  if (!planning.ok) throw new Error('规划不可用')
  return { baseline: digest({ documents: planning.documents, requirements: planning.requirements, issues: planning.issues }), issues: planning.issues }
}

export function planVueGeneration(projectRoot, directory, { template, logic, screens, bindings, actions }) {
  const root = fs.realpathSync(projectRoot)
  if (typeof template !== 'string' || typeof logic !== 'string') throw new Error('缺少生成内容')
  if (![screens, bindings, actions].every(items => Array.isArray(items) && items.every(item => typeof item === 'string'))) throw new Error('缺少完整检查上下文')
  const files = [
    { path: `${directory}/index.vue`, content: `<template>\n${template}\n</template>\n\n<script setup lang="ts" src="./index.ts"></script>\n` },
    { path: `${directory}/index.ts`, content: logic },
  ]
  for (const file of files) target(root, file.path)
  const planning = planningState(root)
  return { root, files, screens: [...screens], bindings: [...bindings], actions: [...actions], planningBaseline: planning.baseline, planningIssues: planning.issues }
}

export async function checkVueGeneration(plan, checkChange) {
  if (typeof checkChange !== 'function') throw new Error('三态检查不可用')
  const snapshot = digest(plan)
  const planning = planningState(plan.root)
  if (planning.baseline !== plan.planningBaseline) throw new Error('规划基线已改变')
  const result = await checkChange({ projectRoot: plan.root, files: plan.files.map(f => f.path), screens: [...plan.screens], bindings: [...plan.bindings], actions: [...plan.actions], baseline: planning.baseline })
  if (digest(plan) !== snapshot || planningState(plan.root).baseline !== planning.baseline) throw new Error('检查后计划或基线已改变')
  return { ...result, status: result?.status === 'block' ? 'block' : 'review', planningIssues: planning.issues, reason: '规则基线和并发安全尚未验证，禁止自动写入' }
}

export async function applyVueGeneration() {
  throw new Error('自动写入已禁用：规则基线与并发安全尚未验证')
}
