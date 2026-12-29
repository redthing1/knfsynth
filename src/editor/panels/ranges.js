import { math } from '../../host/wasm/module.js'
import { defs } from '../../knf/patch/catalog.js'
import { menu, number as controlNumber } from '../fabric/controls.js'
import {
  div,
  span,
  row,
  panel,
  gap,
  pressed,
  mark,
  $,
  $$,
  short,
  icon as iconButton
} from '../fabric/elements.js'
import { Parameter, midi } from '../fabric/parameter.js'
import { canvas } from '../fabric/plot.js'
import { symbol } from '../fabric/symbols.js'
import { clamp, read } from '../model/patch.js'
import { ranges } from '../model/ranges.js'
import { partMenu } from '../workspace/actions.js'
import { val, editor } from '../workspace/context.js'
import { choice, number, power, segments, drag } from '../workspace/controls.js'
import { showZone } from '../workspace/focus.js'
import { solo } from '../workspace/listening.js'
import { live, motion, refresh } from '../workspace/live.js'
import { openPart, setView } from '../workspace/navigation.js'
import { poke } from './play.js'

const keyMode = () => !editor.session.kit && editor.view.rangeKey
function domain() {
  const key = keyMode(),
    axis = ranges.axis(key ? 'key' : 'vel'),
    min = axis.first,
    n = 128 - min
  return {
    key,
    ...axis,
    n,
    label: key ? midi : String,
    at: (x) => clamp(min + Math.floor(x * n), min, 127),
    where: (v) => (v - min + 0.5) / n
  }
}

function rangeBadge(b) {
  const btn = short('Edit ' + b.name + ' ranges', '', () => {
    editor.view.focus = editor.session.editorFor(b)
    editor.view.rangeKey = !editor.session.kit && ranges.pitched(b)
    setView('Ranges')
  })
  return live(btn, (n) => {
    const a = val(b, 'velLow'),
      z = val(b, 'velHigh'),
      c = val(b, 'keyLow'),
      d = val(b, 'keyHigh')
    const vel = a !== 1 || z !== 127 ? 'Vel ' + a + '–' + z : ''
    const key = !editor.session.kit && (c || d < 127) ? midi(c) + '–' + midi(d) : ''
    const role = !editor.session.kit && b.keyRole && defs.part.keyRole.options[b.keyRole]
    n.hidden = !vel && !key && !role
    n.textContent = [vel, key, role].filter(Boolean).join('   ')
  })
}

function play(value) {
  const { session: s, view: v } = editor,
    pad = s.padData
  if (keyMode()) v.rangeNote = value
  else v.rangeVel = value
  poke(pad ? pad.key : (v.rangeNote ?? v.note), {
    v: v.rangeVel,
    alt: s.scope === 'B',
    pad: s.local ? s.pad : ''
  })
  refresh()
}

function rangeToolbar() {
  const { session: s, view: v } = editor
  const mode = s.kit
    ? null
    : segments('Edit range', ['Velocity', 'Key'], keyMode() ? 'Key' : 'Velocity', (_, i) => {
        v.rangeKey = !!i
        editor.redraw.editors()
      })
  const link = pressed(
    short('Move matching boundaries together and share their fade', 'Join', () => {
      s.linkRanges = !s.linkRanges
      pressed(link, s.linkRanges)
    }),
    s.linkRanges
  )
  link.prepend(symbol('links'))
  const pad = s.padData
  const alt = pad
    ? mark(
        row(
          'zone-alt',
          span('', 'MIDI ' + pad.alt + ' ≤'),
          number(pad, 'altMax', { arrows: true })
        ),
        'Highest MIDI velocity for ' + pad.alt + ' · 0 keeps ' + pad.main
      )
    : null
  return row('range-tools', mode, link, alt, menu('Add parallel part', partMenu, '+ Part'))
}

function ruler(d) {
  const bar = mark(div('zone-scale ruler'), 'Play at this ' + (d.key ? 'key' : 'velocity'))
  for (const i of d.key
    ? [0, 12, 24, 36, 48, 60, 72, 84, 96, 108, 120]
    : [1, 16, 32, 48, 64, 80, 96, 112, 127]) {
    const t = span('tick', d.label(i))
    t.style.left = 100 * d.where(i) + '%'
    bar.append(t)
  }
  bar.onpointerdown = (e) => {
    const rect = bar.getBoundingClientRect()
    if (e.button === 0) play(d.at((e.clientX - rect.x) / rect.width))
  }
  const a = span('zone-unit', d.key ? 'Key' : 'Velocity')
  return row(
    'zone-row zone-axis',
    a,
    d.key && span('zone-role', defs.part.keyRole.name),
    bar,
    row('zone-values', span('', 'Low'), span('', 'High'), span('', 'Fade'))
  )
}

function plot(b, d) {
  const label = d.key ? 'key' : 'velocity'
  const n = canvas(
    b.name + ' · Drag either ' + label + ' boundary. Click inside to hear the mix.',
    'zone-plot'
  )
  const other = n.trace('base-line'),
    fill = n.trace('shade'),
    line = n.trace('main-line')
  const left = n.handle('Low'),
    right = n.handle('High'),
    pos = n.handle('Play', 'locator')
  pos(-1, 0)
  const model = (scope) =>
    Object.fromEntries(Object.keys(defs.part).map((k) => [k, read(editor.session.p, b, k, scope)]))
  function bounds(m) {
    const a = (m[d.low] - d.first) / d.n,
      z = (m[d.high] - d.first + 1) / d.n
    let path = 'M' + 360 * a + ' 86'
    if (m[d.fade]) {
      for (let v = m[d.low]; v <= m[d.high]; v++) {
        const gain = math.zone(m, d.key ? v : null, d.key ? null : v)
        path += 'L' + (360 * d.where(v)).toFixed(2) + ' ' + (86 - 69 * gain).toFixed(2)
      }
    } else path += 'V17H' + 360 * z
    return { a, z, path: path + 'L' + 360 * z + ' 86' }
  }
  live(n, () => {
    const { a, z, path } = bounds(model(editor.session.local))
    other(editor.session.local ? bounds(b).path : '')
    line(path)
    fill(path + 'Z')
    left(a, 0.5)
    right(z, 0.5)
    n.classList.toggle(
      'z-off',
      !val(b, 'on') || (!!editor.session.solo && ![b.id, b.pad].includes(editor.session.solo))
    )
  })
  motion(n, (msg) => {
    const local = editor.session.local
    const sounding = (!local || local === msg.scope) && msg.timing?.[b.id]
    const hit = sounding || msg
    const value = d.key ? hit.key : hit.velocity
    pos(value != null && msg.count ? d.where(value) : -1, 0)
    n.classList.toggle('z-playing', !!sounding)
  })
  drag(
    n,
    'Change ' + b.name + ' ' + label,
    (q) => {
      const lo = val(b, d.low),
        hi = val(b, d.high)
      const a = Math.abs(q.x - (lo - d.first) / d.n),
        z = Math.abs(q.x - (hi - d.first + 1) / d.n)
      if (Math.min(a, z) * q.w > 12) {
        play(d.at(q.x))
        return false
      }
      const key = a < z ? d.low : d.high
      return { key, at: val(b, key) }
    },
    (q, { key, at }) => {
      const v = at + Math.round(q.travel('x').dx * d.n)
      editor.session.update(b, key, v)
    }
  )
  return n
}

function zoneRow(b, d) {
  const btn = short('Show ' + b.name + ' below', b.name, () => openPart(b), 'flat zone-name')
  const labels = row('zone-label', power(b), btn, gap(), solo(b))
  const role = d.key && span('zone-role', choice(b, 'keyRole', { arrows: false }))
  const fields = row('zone-values', number(b, d.low), number(b, d.high), number(b, d.fade))
  const line = panel('zone-row', labels, role, plot(b, d), fields)
  line.dataset.zone = b.id
  return line
}

function tests(d) {
  const group = div('zone-comparisons')
  const field = new Parameter({
    name: d.key ? 'Key' : 'Velocity',
    min: d.first,
    max: 127,
    step: 1,
    initial: d.key ? (editor.view.rangeNote ?? editor.view.note) : editor.view.rangeVel,
    change: (p) => play(p.value)
  })
  const check = iconButton(
    'Hear current ' + field.name.toLowerCase(),
    'right',
    () => play(field.value),
    'key'
  )
  const pick = controlNumber(field, { arrows: true })
  const label = span('zone-audition', d.key ? 'Play key' : 'Play velocity')
  let last = ''
  live(group, () => {
    const values = ranges.thresholds(editor.session, d)
    const signature = values.join(',')
    if (signature !== last) {
      last = signature
      const button = (v) =>
        short('Play ' + field.name.toLowerCase() + ' ' + v, d.label(v), () => play(v), 'key')
      const runs = []
      for (const v of values) {
        const previous = runs.at(-1)
        if (previous?.at(-1) === v - 1) previous.push(v)
        else runs.push([v - 1, v])
      }
      group.replaceChildren(...runs.map((run) => row('zone-run', run.map(button))))
    }
    const v = d.key ? (editor.view.rangeNote ?? editor.view.note) : editor.view.rangeVel
    if (!field.editing) field.set(v, true)
    for (const btn of $$('button', group)) pressed(btn, btn.textContent === d.label(v))
  })
  return row('zone-tests', label, check, pick, group)
}

function rangeView(rackRow) {
  const { view: v, session: s } = editor,
    d = domain()
  const old = $('.zone-list')?.scrollTop || 0
  const content = div(
    'zone-list',
    ruler(d),
    s.group.map((b) => zoneRow(b, d))
  )
  const b = s.group.find((t) => t.id === v.part)
  const detail = div('focus-row', rackRow(b || null))
  const view = div('range-view', content, tests(d), detail)
  requestAnimationFrame(() => {
    if (content.isConnected) {
      content.scrollTop = old
      showZone(v.part)
    }
  })
  return view
}

export { rangeToolbar, rangeView, rangeBadge }
