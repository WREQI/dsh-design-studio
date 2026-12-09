/**
 * 转代码保护闸
 *   node test/product-bench-protect.mjs
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadProtect, assertWritable, DEFAULT_PATTERNS, matchProtect } from '../lib/product-bench/protect.js'

let pass = 0
let fail = 0
function check(name, ok, extra = '') {
  if (ok) { pass++; console.log(`✓ ${name}`) } else { fail++; console.log(`✗ ${name} ${extra}`) }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-protect-'))

{
  const r = loadProtect(tmp)
  check('没有清单：走保守默认', r.missing && r.source === 'default' && r.patterns.includes('js/core/'))
  const g = assertWritable(tmp, ['js/core/kit.js', 'css/site.css'], r)
  check('默认拦住 js/core/kit.js', !g.ok && g.failures.some((f) => f.file.includes('js/core/kit.js')))
  check('默认放过 css/site.css', !g.failures.some((f) => f.file.includes('css/')))
  check('拒绝理由是中文', g.failures[0].message.includes('拦住'))
}

fs.mkdirSync(path.join(tmp, 'design'), { recursive: true })
fs.writeFileSync(path.join(tmp, 'design', 'protect.txt'), `# 注释
js/engine/
data/catalog.json
assets/models/
`)
{
  const r = loadProtect(tmp)
  check('读清单：不用默认', !r.missing && r.source === 'file' && r.patterns.includes('js/engine/'))
  const g = assertWritable(tmp, ['js/engine/rig.js', 'js/core/kit.js', 'index.html'], r)
  check('清单拦住 js/engine/', g.failures.some((f) => f.pattern === 'js/engine/'))
  check('清单不再拦 js/core（已有清单）', !g.failures.some((f) => String(f.file).includes('js/core')))
  check('放过 index.html', !g.failures.some((f) => f.file === 'index.html'))
}

check('前缀匹配 data/catalog.json', matchProtect('data/catalog.json', ['data/catalog.json']) === 'data/catalog.json')
check('目录前缀 assets/models/foo.glb', matchProtect('assets/models/foo.glb', ['assets/models/']))
check('默认模式含 js/robots/', DEFAULT_PATTERNS.includes('js/robots/'))
{
  const protect = loadProtect(tmp)
  const traversal = assertWritable(tmp, ['js/../data/catalog.json', '../outside.js'], protect)
  check('规范化路径后仍拦住受保护文件', traversal.failures.some((f) => f.file === 'data/catalog.json'))
  check('目录外路径明确拒绝', traversal.failures.some((f) => f.file === '../outside.js' && f.message.includes('不在产品目录内')))
  fs.symlinkSync(os.tmpdir(), path.join(tmp, 'link'))
  const symlink = assertWritable(tmp, ['link/business.js'], protect)
  check('符号链接路径明确拒绝', !symlink.ok && symlink.failures[0].message.includes('符号链接'))
  const unreadable = assertWritable(tmp, ['css/site.css'], { ok: false, errors: ['读取失败'], patterns: [] })
  check('保护清单读取失败时禁止通过', !unreadable.ok && unreadable.failures[0].message.includes('读取失败'))
}

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
