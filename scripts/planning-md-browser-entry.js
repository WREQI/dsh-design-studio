import { marked } from 'marked'
import createDOMPurify from 'dompurify'

marked.setOptions({ gfm: true, breaks: false })
const purify = createDOMPurify(typeof window !== 'undefined' ? window : globalThis)

const SANITIZE = {
  USE_PROFILES: { html: true },
  ADD_ATTR: ['target'],
  ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto):|[^a-z]|[a-z+.-]+(?:[^a-z+.-:]|$))/i,
}

export function renderMarkdown(md) {
  const src = String(md == null ? '' : md)
  if (!src.trim()) return ''
  return purify.sanitize(marked.parse(src), SANITIZE)
}

function pickServerHtml(sources) {
  for (const s of sources) {
    if (s && typeof s === 'string' && s.trim()) return s
  }
  return ''
}

export function htmlForDoc(doc, heading) {
  if (!doc || doc.error) return ''
  if (heading) return pickServerHtml([doc.section?.html, doc.section?.sanitizedHtml])
  return pickServerHtml([doc.html, doc.sanitizedHtml])
}

export function htmlForHistory(entry) {
  if (!entry) return ''
  return pickServerHtml([entry.html, entry.section?.html, entry.sanitizedHtml])
}