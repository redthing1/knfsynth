import { controlUse } from '../model/assignment.js'
import { id, div, span, $ } from '../fabric/elements.js'
import { freq, ms } from '../fabric/parameter.js'
import { choke } from '../model/choke.js'
import { scaledTime, beatSettings, timingPath } from '../model/timing.js'
import { title } from '../model/patch.js'
import { get, getSource, editor, signal, strokeLabel, tempo, val } from './context.js'
import { motion } from './live.js'

export function readout() {
  const label = id(div('readout'), 'value')
  return motion(label, (info) => label.follow?.(info))
}

// keep the control under the pointer readable before its longer path.
function controlName(name) {
  const parts = name.split(' · ').reverse()
  const label = span(
    'control-name',
    parts.map((part, i) => span('', part, i ? ' · ' : ''))
  )
  label.setAttribute('aria-label', name)
  return label
}

function read(name, value, scope, follow) {
  const n = $('#value')
  if (!n) return
  n.follow = follow
  if (follow && editor.audio?.info) follow(editor.audio.info)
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
      controlName(name),
      span('control-value', value ?? ''),
      ...(scope ? [span('control-scope', scope)] : [])
    )
  }
}

// A route uses the same space as a parameter readout. Leave a newer
// value alone if the musician starts editing while the pointer is here.
export function showPath(line) {
  const n = $('#value')
  if (!n) return
  n.follow = null
  n.replaceChildren(line)
  return () => {
    if (line.parentNode === n) read()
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
  const keys = timingPath(m, p.key)
  if (p.key === keys.sync) p = s.param(m, keys.time)
  const raw = title(s.p, m, p.key)
  if (p.key === 'on') return read(raw, val(m, 'on') ? 'On' : 'Off', editScope(m))
  const target = m.kind === 'route' ? get(m.to) : m
  const key = m.kind === 'route' ? m.key : p.key
  const role = m.kind !== 'route' || p.key === 'amount' ? controlUse(s, target, key) : null
  const factor = scaledTime(s, m, p.key, tempo())
  const units = beatSettings(s, m, p.key)
  const timed = (factor !== 1 || units) && p.value
  const detail = timed ? (units?.rate ? freq : ms)(p.value * factor) : p.secondary()
  const base = p.format()
  const extra = span('control-detail', detail ? (timed ? ' → ' : ' · ') + detail : '')
  const played = span('played-value')
  const value = [base, played, extra]
  let name = raw
  if (key === 'depth' && role)
    name = m.kind === 'route' ? getSource(m.from).name + ' · ' + role.label : role.label
  else if (role) value.push(' · ' + role.label)

  if (!s.targets.has(m.id + '.' + p.key)) return read(name, value, editScope(m))
  // the dial and text entry always edit the base. show what the moving tick means.
  read(name, value, editScope(m), (info) => {
    const result = info.controls?.[m.id] ? p.format(signal(m, p.key, info.controls)) : base
    const next = result === base ? '' : ' → ' + result
    if (played.textContent === next) return
    played.textContent = next
    extra.hidden = !!next
  })
}

export { read, showParam, scopeMark }
