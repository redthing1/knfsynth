import { oscillatorUse } from '../model/assignment.js'
import { span, $ } from '../fabric/elements.js'
import { ms } from '../fabric/parameter.js'
import { pathFor } from '../model/scans.js'
import { choke } from '../model/choke.js'
import { scaledTime, beatSettings } from '../model/timing.js'
import { title } from '../model/patch.js'
import { get, editor, strokeLabel, tempo } from './context.js'

function read(name, value, scope) {
  const n = $('#value')
  if (!n) return
  if (!name) {
    const s = editor.session
    const pad = s.padData
    const count = pad ? s.group.length : s.p.parts.length
    const parts = count + (count === 1 ? ' part' : ' parts')
    const routes = s.p.links.length
    const grouped = pad?.choke
    const caption = pad
      ? pad.name + (grouped ? choke.suffix(pad) : ' · ' + parts)
      : parts + '  ·  ' + routes + (routes === 1 ? ' route' : ' routes')
    const label = span('patch-caption', caption)
    if (grouped) label.title = parts
    n.replaceChildren(label)
  } else {
    n.replaceChildren(
      span('control-name', name),
      span('control-value', value ?? ''),
      ...(scope ? [span('control-scope', scope)] : [])
    )
  }
}

// the scope selector belongs to the pad. motion sources and the mix
// stay shared even when a route into that pad changes for one stroke.
function editScope(m) {
  const s = editor.session
  if (!s.local) return ''
  if (s.scopeFor(m)) return strokeLabel(s)
  if (m.kind === 'pad') return m.name
  if (m.kind === 'event' || m.kind === 'transport') return 'Pattern'
  return 'Kit'
}

function scopeMark(m) {
  const scope = editScope(m)
  if (!scope) return
  const mark = span('control-scope', scope)
  mark.title = editor.session.applies(m)
    ? 'Edits apply to ' + scope + ' only'
    : m.kind === 'pad'
      ? 'Both strokes'
      : 'Shared across the kit'
  return mark
}

function showParam(p) {
  const s = editor.session,
    m = p.node
  if (!m) return
  const keys = pathFor(p.key)
  if (p.key === keys.sync) p = s.param(m, keys.time)
  const raw = title(s.p, m, p.key)
  const target = m.kind === 'route' ? get(m.to) : m
  const key = m.kind === 'route' ? m.key : p.key
  const role = m.kind !== 'route' || p.key === 'amount' ? oscillatorUse(s, target, key) : null
  const factor = scaledTime(s, m, p.key, tempo())
  const timed = (factor !== 1 || beatSettings(s, m, p.key)) && p.value
  const detail = timed ? ms(p.value * factor) : p.secondary()
  const value = [p.format(), detail && span('control-detail', timed ? ' → ' : ' · ', detail)]
  if (key === 'depth' && role) {
    const name = m.kind === 'route' ? get(m.from).name + ' · ' + role.label : role.label
    read(name, value, editScope(m))
  } else {
    if (role) value.push(' · ' + role.label)
    read(raw, value, editScope(m))
  }
}

export { read, showParam, scopeMark }
