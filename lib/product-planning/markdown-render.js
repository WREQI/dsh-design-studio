import { marked } from './vendor/marked.esm.js'

const ALLOWED_TAGS = new Set([
  'a', 'blockquote', 'br', 'code', 'del', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'hr', 'img', 'li', 'ol', 'p', 'pre', 'strong', 'table', 'tbody', 'td', 'th', 'thead', 'tr', 'ul',
])

const ALLOWED_ATTRS = new Set(['href', 'title', 'alt', 'src', 'align', 'colspan', 'rowspan', 'scope'])

const BLOCKED_TAGS = /<\s*\/?\s*(script|style|iframe|object|embed|form|input|button|textarea|select|link|meta|base|svg|math)\b[^>]*>/gi

marked.use({ gfm: true, breaks: false })

function isSafeUrl(value) {
  if (!value || typeof value !== 'string') return true
  const v = value.trim().replace(/[\u0000-\u001F\u007F\s]+/g, '').toLowerCase()
  if (v.startsWith('javascript:') || v.startsWith('vbscript:') || v.startsWith('data:text/html')) return false
  return true
}

function stripEventAttrs(text) {
  return text
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s+(formaction|xlink:href)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
}

function sanitizeAttrValue(name, value) {
  if (!ALLOWED_ATTRS.has(name)) return null
  if ((name === 'href' || name === 'src') && !isSafeUrl(value)) return null
  return String(value).replace(/"/g, '&quot;')
}

function sanitizeHtml(html) {
  let out = String(html).replace(BLOCKED_TAGS, '')
  out = stripEventAttrs(out)
  return out.replace(/<\s*(\/?)([a-z0-9]+)\b([^>]*)>/gi, (full, close, tag, attrs) => {
    const name = tag.toLowerCase()
    if (!ALLOWED_TAGS.has(name)) return ''
    if (close) return `</${name}>`
    const kept = []
    for (const m of attrs.matchAll(/\s+([a-z][a-z0-9-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
      const val = sanitizeAttrValue(m[1].toLowerCase(), m[2] ?? m[3] ?? m[4] ?? '')
      if (val != null) kept.push(`${m[1].toLowerCase()}="${val}"`)
    }
    return `<${name}${kept.length ? ' ' + kept.join(' ') : ''}>`
  })
}

export function renderPlanningHtml(text) {
  const raw = marked.parse(String(text ?? ''), { async: false })
  return sanitizeHtml(raw).trim()
}