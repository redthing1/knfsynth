import { span, $ } from '../fabric/elements.js'
import { title } from '../model/patch.js'
import { get, editor } from './context.js'

function read(name, value, scope) {
  const n = $('#value')
  if (!n) return
  if (!name) {
    n.replaceChildren(
      span(
        'patch-caption',
        editor.session.kit
          ? editor.session.padData.name +
              ' · ' +
              editor.session.group.length +
              (editor.session.group.length === 1 ? ' part' : ' parts')
          : editor.session.p.parts.length +
              ' ' +
              (editor.session.p.parts.length === 1 ? 'part' : 'parts') +
              '  ·  ' +
              editor.session.p.links.length +
              ' routes'
      )
    )
  } else {
    n.replaceChildren(
      span('control-name', name),
      span('control-value', value ?? ''),
      ...(scope ? [span('control-scope', scope)] : [])
    )
  }
}

function showParam(p) {
  const s = editor.session,
    m = p.node
  if (!m) return
  const desc =
    m.kind === 'route'
      ? get(m.from).name + ' → ' + title(s.p, get(m.to), m.key)
      : title(s.p, m, p.key)
  read(
    desc,
    p.format(),
    s.scopeFor(m)
      ? s.has(m, p.key)
        ? s.scope === 'B'
          ? s.padData.alt
          : s.padData.main
        : 'Shared'
      : ''
  )
}

export { read, showParam }
