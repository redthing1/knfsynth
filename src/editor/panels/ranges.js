import { math } from '../../host/wasm/module.js'
import { defs } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { div, span, row, panel, gap, pressed, mark, $, short } from '../fabric/elements.js'
import { midi } from '../fabric/parameter.js'
import { canvas } from '../fabric/plot.js'
import { symbol } from '../fabric/symbols.js'
import { clamp } from '../model/patch.js'
import { ranges } from '../model/ranges.js'
import { partMenu } from '../workspace/actions.js'
import { val, editor } from '../workspace/context.js'
import { choice, number, power, segments, drag } from '../workspace/controls.js'
import { showZone } from '../workspace/focus.js'
import { solo } from '../workspace/listening.js'
import { live, motion } from '../workspace/live.js'
import { openPart } from '../workspace/navigation.js'
import { rangeTest, testBar } from './range_test.js'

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

function ruler(d, test) {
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
    if (e.button === 0) test.play(d.at((e.clientX - rect.x) / rect.width))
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

function plot(b, d, test) {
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
  const dot = n.handle('Test note', 'zone-dot')
  pos(-1, 0)
  const hint = span('zone-hint')
  n.append(hint)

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

  function markNote({ key, velocity }) {
    const settings = ranges.settings(editor.session, b, velocity)
    const gain = math.zone(settings, b.pad ? null : key, velocity)
    dot(d.where(d.key ? key : velocity), 0.86 - 0.69 * gain)
    dot.element.classList.toggle('outside', !gain)

    // An open curve can still be unreachable along the other axis.
    const miss = b.pad
      ? ''
      : d.key
        ? ranges.missed(settings, null, velocity)
        : ranges.missed(settings, key)
    if (hint.textContent !== miss) hint.textContent = miss
  }

  test.follow(markNote)
  live(n, () => {
    const { a, z, path } = bounds(ranges.settings(editor.session, b))
    markNote(test.note())
    other(editor.session.local ? bounds(b).path : '')
    line(path)
    fill(path + 'Z')
    left(a, 0.5)
    right(z, 0.5)
    n.classList.toggle('z-off', !val(b, 'on') || !editor.session.inSolo(b))
  })
  motion(n, (msg) => {
    const local = editor.session.local
    const sounding =
      (!local || local === msg.scope) && editor.session.inSolo(b) && msg.timing?.[b.id]
    const value = d.key ? sounding?.key : sounding?.velocity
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
        test.play(d.at(q.x))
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

function zoneRow(b, d, test) {
  const btn = short('Show ' + b.name + ' below', b.name, () => openPart(b), 'flat zone-name')
  const labels = row('zone-label', power(b), btn, gap(), solo(b))
  const role = d.key && span('zone-role', choice(b, 'keyRole', { arrows: false }))
  const fields = row('zone-values', number(b, d.low), number(b, d.high), number(b, d.fade))
  const line = panel('zone-row', labels, role, plot(b, d, test), fields)
  line.dataset.zone = b.id
  return line
}

function rangeView(board) {
  const { view: v, session: s } = editor,
    d = domain()
  const test = rangeTest(d)
  const old = $('.zone-list')?.scrollTop || 0
  const content = div(
    'zone-list',
    ruler(d, test),
    s.group.map((b) => zoneRow(b, d, test))
  )
  const view = div('range-view', content, testBar(d, test), div('zone-desk', board))
  view.strike = test.strike
  requestAnimationFrame(() => {
    if (content.isConnected) {
      content.scrollTop = old
      showZone(v.part)
    }
  })
  return view
}

export { rangeToolbar, rangeView }
