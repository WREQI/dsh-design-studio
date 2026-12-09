/**
 * 用 esbuild 打包 marked + DOMPurify → lib/planning-markdown-bundle.cjs（IIFE）
 * 运行：node scripts/embed-planning-markdown.mjs
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const esbuildBin = path.join(root, 'node_modules/esbuild/bin/esbuild')
const entry = path.join(root, 'scripts/planning-md-browser-entry.js')
const out = path.join(root, 'lib/planning-markdown-bundle.cjs')

execFileSync(process.execPath, [
  esbuildBin,
  entry,
  '--bundle',
  '--format=iife',
  '--global-name=__DSH_PLANNING_MD__',
  '--platform=browser',
  '--outfile=' + out,
], { stdio: 'inherit', cwd: root })

let js = fs.readFileSync(out, 'utf8')
if (!js.startsWith('/**')) {
  js = `/**
 * 规划 Markdown → 消毒 HTML（marked + DOMPurify，scripts/embed-planning-markdown.mjs 生成）
 * 勿手改。
 */
` + js
}
js += `
;(function (g, api) {
  if (api && g) g.__DSH_PLANNING_MD__ = api
  if (typeof module !== 'undefined' && module.exports && api) module.exports = api
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, typeof __DSH_PLANNING_MD__ !== 'undefined' ? __DSH_PLANNING_MD__ : null);
`
fs.writeFileSync(out, js)
console.log('wrote', out, fs.statSync(out).size, 'bytes')