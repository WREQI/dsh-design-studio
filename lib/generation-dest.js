/** 转代码写盘目标：与交接面板 genDestRejected 同规则，供服务端与测试共用 */

export function generationDestRejected(designRoot, dest) {
  const d = String(dest || '').replace(/\/$/, '')
  const dr = String(designRoot || '').replace(/\/$/, '')
  if (dr && d && (d === dr || d.startsWith(dr + '/'))) return 'design'
  if (/\bphase1-dcd\b/i.test(d)) return 'phase1-dcd'
  return ''
}

export function generationDirectoryRejected(productRoot, directory, designRoot = '') {
  const rel = String(directory || '').replace(/\\/g, '/').replace(/\/$/, '')
  if (!rel || rel.includes('..') || rel.startsWith('/')) return 'invalid'
  if (rel === 'design' || rel.startsWith('design/')) return 'design-meta'
  if (/\bphase1-dcd\b/i.test(rel)) return 'phase1-dcd'
  if (designRoot && productRoot) {
    const abs = String(productRoot).replace(/\/$/, '') + '/' + rel
    const why = generationDestRejected(designRoot, abs)
    if (why) return why
  }
  return ''
}

export function assertGenerationDirectory(productRoot, directory, designRoot = '') {
  const why = generationDirectoryRejected(productRoot, directory, designRoot)
  if (why === 'invalid') throw new Error('非法目标路径')
  if (why === 'design-meta' || why === 'design') throw new Error('不能写入设计目录')
  if (why === 'phase1-dcd') throw new Error('不能写入含 phase1-dcd 的路径')
}