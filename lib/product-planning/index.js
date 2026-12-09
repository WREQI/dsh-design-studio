import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { findBenchRoot, loadSlices } from '../product-bench/loader.js'
import { loadBindings, resolveBindings } from '../product-bench/bindings.js'
import { renderPlanningHtml } from './markdown-render.js'

const MAX_BYTES = 2 * 1024 * 1024
const classes = new Set(['rule', 'reference', 'deferred', 'unreviewed'])
export const requirementClassKeys = ['unreviewed', 'rule', 'reference', 'deferred']

export function requirementClassificationCounts(requirements, { path, sliceIds } = {}) {
  let list = requirements
  if (path) list = list.filter(r => r.source?.path === path)
  if (sliceIds && sliceIds.size) list = list.filter(r => r.sliceIds.some(id => sliceIds.has(id)))
  const counts = Object.fromEntries(requirementClassKeys.map(k => [k, 0]))
  for (const r of list) if (counts[r.classification] != null) counts[r.classification]++
  return { total: list.length, ...counts }
}

function sectionLine(documents, docPath, heading) {
  const doc = documents.find(d => d.path === docPath)
  if (!doc) return undefined
  const matches = doc.sections.filter(s => s.heading === heading)
  if (matches.length !== 1) return undefined
  return matches[0].line
}

export function slimPlanningRequirement(r, documents) {
  const source = { path: r.source.path, heading: r.source.heading }
  const line = sectionLine(documents, r.source.path, r.source.heading)
  if (line != null) source.line = line
  return { id: r.id, classification: r.classification, sliceIds: r.sliceIds, source }
}


const planningGlobalIssueCodes = ['root_missing', 'manifest_missing', 'manifest_invalid']

export function relatedSliceIdsForScope(root, { screens = [], bindings = [] } = {}) {
  const wantScreens = [].concat(screens).map(s => String(s).trim()).filter(Boolean)
  const wantBinds = [].concat(bindings).map(s => String(s).trim()).filter(Boolean)
  if (!wantScreens.length && !wantBinds.length) return { sliceIds: null, screens: wantScreens, bindings: wantBinds }
  const { slices } = loadSlices(root)
  const loadedBindings = loadBindings(root)
  const relatedIds = new Set()
  for (const b of wantBinds) for (const s of resolveBindings(loadedBindings.map, slices, b)) relatedIds.add(s.id)
  for (const s of slices) if (wantScreens.includes(s.screen)) relatedIds.add(s.id)
  return { sliceIds: relatedIds, screens: wantScreens, bindings: wantBinds }
}

export function planningRequirementsForSliceIds(requirements, sliceIds) {
  if (!sliceIds || !sliceIds.size) return []
  return requirements.filter(r => r.sliceIds.some(id => sliceIds.has(id)))
}

export function planningIssuesForSliceIds(issues, requirements, sliceIds) {
  if (!sliceIds || !sliceIds.size) return issues.filter(i => planningGlobalIssueCodes.includes(i.code))
  const relatedIds = new Set(planningRequirementsForSliceIds(requirements, sliceIds).map(r => r.id))
  return issues.filter(i => planningGlobalIssueCodes.includes(i.code) || (i.id && relatedIds.has(i.id)))
}

export function slimPlanningIssue(i) {
  const out = { code: i.code }
  if (i.path != null && i.path !== '') out.path = i.path
  if (i.heading != null && i.heading !== '') out.heading = i.heading
  if (i.id != null && i.id !== '') out.id = i.id
  if (i.message != null && i.message !== '') out.message = i.message
  return out
}
const slash = s => s.split(path.sep).join('/')
export const normalizeSection = text => String(text).replace(/\r\n?/g, '\n').normalize('NFC').replace(/[ \t]+$/gm, '').trim()
export const sectionHash = text => createHash('sha256').update(normalizeSection(text), 'utf8').digest('hex')

export function documentTitle(sections, rel) {
  const h1 = sections.find(s => s.level === 1 && s.heading)
  if (h1) return h1.heading
  const base = path.basename(rel, path.extname(rel))
  return base || rel
}

export function sectionsOf(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n')
  const starts = []
  let fence = null
  for (let i = 0; i < lines.length; i++) {
    const f = lines[i].match(/^ {0,3}(`{3,}|~{3,})/)
    if (f) { if (!fence) fence = [f[1][0], f[1].length]; else if (f[1][0] === fence[0] && f[1].length >= fence[1]) fence = null; continue }
    if (fence) continue
    const m = lines[i].match(/^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/)
    if (m) starts.push({ line: i, level: m[1].length, heading: m[2] })
  }
  if (!starts.length || starts[0].line > 0) starts.unshift({ line: 0, level: 0, heading: '' })
  return starts.map((s, i) => {
    const content = lines.slice(s.line, starts[i + 1]?.line ?? lines.length).join('\n')
    return { heading: s.heading, level: s.level, line: s.line + 1, content, sectionHash: sectionHash(content) }
  }).filter(s => s.content.trim())
}

function safeFile(root, rel) {
  if (typeof rel !== 'string' || !rel || rel.includes('\\') || path.posix.isAbsolute(rel) || rel.split('/').some(p => !p || p === '.' || p === '..')) throw new Error('非法文档路径')
  if (!(rel === 'README.md' || /^docs\/.+\.md$/i.test(rel))) throw new Error('不支持的文档路径')
  const base = fs.realpathSync(root)
  const file = path.join(base, rel)
  let current = base
  for (const part of rel.split('/')) { current = path.join(current, part); if (fs.lstatSync(current).isSymbolicLink()) throw new Error('不允许符号链接') }
  const real = fs.realpathSync(file)
  if (!real.startsWith(base + path.sep)) throw new Error('路径越界')
  const stat = fs.statSync(real)
  if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error('文档不是普通文件或超过大小限制')
  return real
}

export function discoverDocuments(root) {
  const files = [], issues = []
  function visit(rel) {
    let entries
    try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }) } catch (e) { issues.push({ code: 'directory_unreadable', path: rel, message: e.message }); return }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const p = slash(path.join(rel, e.name))
      if (e.isSymbolicLink()) { issues.push({ code: 'symlink', path: p }); continue }
      if (e.isDirectory()) visit(p)
      else if (/\.md$/i.test(e.name)) files.push(p)
    }
  }
  if (fs.existsSync(path.join(root, 'README.md'))) files.push('README.md')
  if (fs.existsSync(path.join(root, 'docs'))) {
    if (fs.lstatSync(path.join(root, 'docs')).isSymbolicLink()) issues.push({ code: 'symlink', path: 'docs' })
    else visit('docs')
  }
  return { files, issues }
}

export function loadPlanning(start) {
  const root = findBenchRoot(start)
  if (!root) return { ok: false, root: '', documents: [], requirements: [], issues: [{ code: 'root_missing' }] }
  const found = discoverDocuments(root), issues = [...found.issues], documents = []
  for (const rel of found.files) {
    try {
      const text = fs.readFileSync(safeFile(root, rel), 'utf8')
      const sections = sectionsOf(text)
      documents.push({
        path: rel,
        text,
        html: renderPlanningHtml(text),
        sections: sections.map(s => ({ ...s, html: renderPlanningHtml(s.content) })),
      })
    } catch (e) { issues.push({ code: 'document_unreadable', path: rel, message: e.message }) }
  }
  let manifest = { version: 1, documents: [], requirements: [] }
  try {
    const file = path.join(root, 'design', 'planning.json')
    if (fs.existsSync(file)) {
      const real = fs.realpathSync(file), base = fs.realpathSync(root)
      if (fs.lstatSync(path.join(root, 'design')).isSymbolicLink() || !real.startsWith(base + path.sep) || fs.lstatSync(file).isSymbolicLink() || fs.statSync(real).size > MAX_BYTES) throw new Error('规划登记文件不安全或过大')
      manifest = JSON.parse(fs.readFileSync(real, 'utf8'))
      if (manifest.version !== 1 || !Array.isArray(manifest.documents) || !Array.isArray(manifest.requirements)) throw new Error('规划登记格式无效')
    } else issues.push({ code: 'manifest_missing' })
  } catch (e) { issues.push({ code: 'manifest_invalid', message: e.message }); manifest = { version: 1, documents: [], requirements: [] } }
  const sliceIds = new Set(loadSlices(root).slices.map(s => s.id)), ids = new Set(), requirements = []
  for (const r of manifest.requirements) {
    if (!r || typeof r.id !== 'string' || !r.id || ids.has(r.id) || !r.source || typeof r.source.path !== 'string' || typeof r.source.heading !== 'string' || typeof r.source.sectionHash !== 'string' || !classes.has(r.classification) || !Array.isArray(r.sliceIds) || r.sliceIds.some(id => typeof id !== 'string') || typeof r.reason !== 'string' || typeof r.phase !== 'string') { issues.push({ code: 'requirement_invalid', id: r?.id || '' }); continue }
    ids.add(r.id); requirements.push(r)
    const doc = documents.find(d => d.path === r.source.path)
    const matches = doc?.sections.filter(s => s.heading === r.source.heading) || []
    if (!matches.length) issues.push({ code: 'source_missing', id: r.id, path: r.source.path, heading: r.source.heading })
    else if (matches.length > 1) issues.push({ code: 'source_ambiguous', id: r.id, path: r.source.path, heading: r.source.heading })
    else if (matches[0].sectionHash !== r.source.sectionHash) issues.push({ code: 'source_changed', id: r.id, path: r.source.path, heading: r.source.heading })
    for (const id of r.sliceIds) if (!sliceIds.has(id)) issues.push({ code: 'slice_missing', id: r.id, sliceId: id })
    if (r.classification === 'rule' && !r.sliceIds.length) issues.push({ code: 'rule_unlinked', id: r.id })
    if (r.classification === 'unreviewed') issues.push({ code: 'requirement_unreviewed', id: r.id })
  }
  for (const doc of documents) for (const sec of doc.sections) {
    if (!requirements.some(r => r.source.path === doc.path && r.source.heading === sec.heading)) issues.push({ code: 'section_unreviewed', path: doc.path, heading: sec.heading, line: sec.line })
  }
  for (const item of manifest.documents) {
    const p = typeof item === 'string' ? item : item?.path
    if (typeof p !== 'string' || !documents.some(d => d.path === p)) issues.push({ code: 'document_missing', path: p || '' })
  }
  return { ok: true, root, documents, requirements, issues }
}

const gitEnv = { ...process.env, GIT_OPTIONAL_LOCKS: '0' }
const gitOpts = { encoding: 'utf8', timeout: 5000, maxBuffer: MAX_BYTES, env: gitEnv }

function registeredDocumentPaths(root) {
  const file = path.join(root, 'design', 'planning.json')
  if (!fs.existsSync(file)) return null
  let manifest
  try {
    const base = fs.realpathSync(root)
    const real = fs.realpathSync(file)
    if (fs.lstatSync(path.join(root, 'design')).isSymbolicLink() || !real.startsWith(base + path.sep) || fs.lstatSync(file).isSymbolicLink() || fs.statSync(real).size > MAX_BYTES) return null
    manifest = JSON.parse(fs.readFileSync(real, 'utf8'))
  } catch { return null }
  if (manifest.version !== 1 || !Array.isArray(manifest.documents)) return null
  return new Set(manifest.documents.map(item => (typeof item === 'string' ? item : item?.path)).filter(p => typeof p === 'string' && p))
}

function gitRevExists(root, rev) {
  try { execFileSync('git', ['-C', root, 'cat-file', '-e', `${rev}^{commit}`], { stdio: 'ignore', timeout: 3000, env: gitEnv }); return true } catch { return false }
}

function gitFileAt(root, commit, rel) {
  if (!/^[0-9a-f]{40}$/i.test(commit) || !gitRevExists(root, commit)) throw new Error('无效提交')
  const out = execFileSync('git', ['-C', root, '--no-pager', 'show', `${commit}:${rel}`], { ...gitOpts, maxBuffer: MAX_BYTES + 1 })
  if (Buffer.byteLength(out, 'utf8') > MAX_BYTES) throw new Error('历史正文超过大小限制')
  return out
}

function gitPatchAt(root, commit, rel) {
  if (!/^[0-9a-f]{40}$/i.test(commit) || !gitRevExists(root, commit)) return ''
  try {
    const out = execFileSync('git', ['-C', root, '--no-pager', 'show', '--format=', '--no-color', commit, '--', `:(literal)${rel}`], gitOpts)
    return out.length > MAX_BYTES ? out.slice(0, MAX_BYTES) : out
  } catch { return '' }
}

export function documentHistory(root, rel, { heading } = {}) {
  safeFile(root, rel)
  const registered = registeredDocumentPaths(root)
  if (!registered?.has(rel)) throw new Error('未登记文档')
  const result = execFileSync('git', ['-C', root, '--no-pager', 'log', '-n', '50', '--format=%H%x09%aI%x09%s', '--', `:(literal)${rel}`], gitOpts)
  return result.trim().split('\n').filter(Boolean).map(line => {
    const [commit, date, ...subject] = line.split('\t')
    const entry = { commit, date, subject: subject.join('\t'), patch: gitPatchAt(root, commit, rel) }
    try {
      const text = gitFileAt(root, commit, rel)
      entry.text = text
      entry.html = renderPlanningHtml(text)
      if (heading != null && heading !== '') {
        const matches = sectionsOf(text).filter(s => s.heading === heading)
        if (matches.length === 1) {
          entry.section = {
            heading,
            content: matches[0].content,
            sectionHash: matches[0].sectionHash,
            html: renderPlanningHtml(matches[0].content),
          }
        }
      }
    } catch (e) { entry.textError = e.message }
    return entry
  })
}