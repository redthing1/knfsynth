import { math } from '../../host/wasm/module.js'
import { envelopes, labels, inputContour, songContour } from '../../knf/patch/catalog.js'
import { contourControls } from '../modules/contour.js'
import { menu } from '../fabric/controls.js'
import { div, span, row, head, panel, gap, pressed, short, cmd } from '../fabric/elements.js'
import { fmt, ms } from '../fabric/parameter.js'
import { canvas, curve, fill } from '../fabric/plot.js'
import { read, paths } from '../model/patch.js'
import { envelopeTimes, scaledTime } from '../model/timing.js'
import { envelope } from '../modules/envelope.js'
import { fieldTime, fieldControls } from '../modules/field.js'
import { partMenu, addMod } from '../workspace/actions.js'
import { beatMenu } from '../modules/beats.js'
import { part, val, param, tint, editor, tempo } from '../workspace/context.js'
import { pair, number, power, source, drag } from '../workspace/controls.js'
import { solo, tap } from '../workspace/listening.js'
import { live, timed, trackScan } from '../workspace/live.js'
import { openDrawing, open, setView } from '../workspace/navigation.js'
import { read as viewRead } from '../workspace/readout.js'

const ranges = [60, 125, 250, 500, 1000, 2000, 4000, 8000]
function timeToolbar() {
  const v = editor.view
  return row(
    'time-toolbar',
    pressed(
      short('Include modulation envelopes', 'Envelopes', () => {
        v.showMod = !v.showMod
        editor.redraw.editors()
      }),
      v.showMod
    ),
    menu(
      'Preview key length',
      () =>
        [60, 120, 250, 500, 1000, 2000, 3000, 4000].map((x) =>
          cmd(ms(x), () => {
            v.hold = x
            editor.redraw.editors()
          })
        ),
      'Gate ' + ms(v.hold)
    ),
    menu(
      'Visible time',
      () =>
        ranges.map((x) =>
          cmd(ms(x), () => {
            v.zoom = x
            editor.redraw.editors()
          })
        ),
      'Range ' + ms(v.zoom)
    )
  )
}

function axis() {
  const scale = div('ruler')
  for (let i = 0; i <= 8; i++) {
    const t = span('tick', i === 0 ? '0' : ms((editor.view.zoom * i) / 8))
    t.style.left = i * 12.5 + '%'
    scale.append(t)
  }
  return row(
    'time-row axis',
    span('timeline-name', 'At trigger'),
    scale,
    span('time-values', 'Base envelope')
  )
}

function events(m, scope) {
  return envelopeTimes(m, (key) => read(editor.session.p, m, key, scope), editor.view.hold)
}

function pointing(m) {
  const points = events(m, editor.session.scopeFor(m))
  const { wait, a, d, s, r, gate } = points
  const cv = (x) => x / editor.view.zoom
  return {
    delay: [cv(wait), 0.91],
    a: [cv(wait + a), 0.09],
    d: [cv(wait + a + d), 0.91 - s * 0.0082],
    r: [cv(gate + r), 0.91]
  }
}

function track(m, b) {
  const s = editor.session,
    v = editor.view,
    n = canvas('Move the start, reshape the handles or drag between them', 'time-graph')
  const ref = n.trace('base-line'),
    area = n.trace('shade'),
    line = n.trace(),
    gateLine = n.trace('gate-line')
  const handles = ['delay', 'a', 'd', 'r'].map((k) => [k, n.handle(k, 'node ' + k)])
  const path = (points) =>
    math.traceEnvelope(points, (sample) => {
      // Include the exact onset, peak and gate even for subpixel attacks.
      const { wait, a, d, gate, r } = points,
        axis = editor.view.zoom
      const times = [0, wait, wait + a, wait + a + d, gate, gate + r, axis]
        .filter((t) => t <= axis)
        .sort((a, b) => a - b)
      let dstr = ''
      for (let i = 1; i < times.length; i++) {
        const t0 = times[i - 1],
          t1 = times[i]
        if (t0 === t1) continue
        const seg = curve(88, (x) => 0.91 - 0.82 * sample(x * axis, gate), t0 / axis, t1 / axis)
        dstr += dstr ? seg.replace('M', 'L') : seg
      }
      return dstr
    })
  live(n, () => {
    const settings = events(m, s.scopeFor(m)),
      points = pointing(m),
      d = path(settings)
    const x = (settings.gate / editor.view.zoom) * 360
    gateLine(x < 360 ? 'M' + x + ' 0v100' : '')
    line(d)
    area(fill(d))
    ref(s.scopeFor(m) ? path(events(m, '')) : '')
    for (const [key, place] of handles) {
      const [x, y] = points[key]
      const hidden =
        (key === 'r' &&
          settings.s === 0 &&
          settings.wait + settings.a + settings.d < settings.gate) ||
        (['a', 'd'].includes(key) && x * editor.view.zoom > settings.gate)
      place(hidden ? -1 : x, y)
    }
  })
  envelope.track(n, m, (age) => age / editor.view.zoom)
  drag(
    n,
    'Time · ' + (b?.name || m.name),
    (q) => {
      const p = pointing(m),
        original = events(m, s.scopeFor(m))
      const decayEnd = original.wait + original.a + original.d
      const candidates = Object.entries(p).filter(
        ([k, [a]]) =>
          a <= 1 &&
          (k === 'r'
            ? original.s > 0 || decayEnd >= original.gate
            : k === 'delay' || a * v.zoom <= original.gate)
      )
      const near = candidates
        .map(([k, [x, y]]) => [Math.hypot((x - q.x) * q.w, (y - q.y) * q.h), k])
        .sort((a, b) => a[0] - b[0])[0]
      return { p, original, k: near?.[0] <= 14 ? near[1] : 'delay' }
    },
    (q, { original, k }) => {
      const { dx, dy } = q.travel(k === 'd' ? undefined : 'x')
      const key = k === 'delay' ? 'wait' : k
      const factor = k === 'delay' ? 1 : original.factor
      s.update(m, key, (original[key] + dx * v.zoom) / factor)
      if (k === 'd') s.update(m, 's', original.s - dy / 0.0082)
      viewRead((b?.name || m.name) + ' · ' + param(m, key).name, ms(val(m, key) * factor))
    }
  )
  return n
}

function contourTime(m) {
  const plot = canvas('Edit ' + m.name + ' in Motion', 'time-graph')
  const area = plot.trace('shade')
  const line = plot.trace()
  const release = plot.trace('gate-line')
  const position = plot.handle('Song', 'locator')
  let span
  const scan = trackScan(plot, m, (point) => {
    position(point && songContour(m) ? point.x * span : -1, 0)
  })
  timed(plot, () => {
    const { zoom, hold } = editor.view
    const scale = scaledTime(editor.session, m, 'time', tempo())
    const gate = songContour(m) ? zoom : hold
    span = (m.time * scale) / zoom
    const path = math.traceContour(
      m,
      (sample) => curve(600, (x) => 0.91 - 0.82 * sample(x * zoom, gate)),
      scale
    )
    line(path)
    area(fill(path))
    release(gate < zoom ? 'M' + (gate / zoom) * 360 + ' 0v100' : '')
    scan()
  })
  envelope.track(plot, m, (age) => age / editor.view.zoom)
  plot.onclick = () => open(m.id)
  return plot
}

function timeRow(m, b) {
  const mod = envelopes.includes(m.kind)
  const name = mod
    ? source(m)
    : short(
        'Open ' + b.name + ' in Desk',
        b.name,
        () => {
          setView('Desk')
          open(m.id)
        },
        'flat'
      )
  if (!mod) name.dataset.part = b.id
  const title = mod
    ? div('timeline-name time-env', row('', power(m), name), envelope.start(m))
    : div('timeline-name time-amp', row('', power(b), name, gap(), solo(b)), envelope.duration(m))
  const contour = m.kind === 'contour'
  const fields = contour
    ? div('time-values', contourControls(m))
    : row(
        'time-values',
        ...['wait', 'a', 'd', 's', 'r'].map((k) =>
          div(
            'time-value',
            span('', k === 'wait' ? 'Start' : k.toUpperCase()),
            number(m, k, {
              format: (v) => (k === 's' ? fmtP(v) : v < 100 ? fmt(v) + ' ms' : ms(v))
            })
          )
        )
      )
  const r = panel('time-row', title, contour ? contourTime(m) : track(m, b), fields)
  r.dataset.module = m.id
  if (mod) tint(r, m)
  if (contour)
    live(r, (n) => {
      n.hidden = inputContour(m)
    })
  return r
}

const fmtP = (v) => Math.round(v) + '%'
// An unlooped noise field has a natural position under its amplitude
// envelope. Frame positions and the original frequency editor share data.
function fieldRow(m, b) {
  const name = short(
    'Edit the bands in ' + b.name,
    m.name,
    () => {
      if (m.kind === 'bank') return openDrawing(m)
      setView('Desk')
      open(m.id)
    },
    'flat'
  )
  const title = row('timeline-name', power(m), name, gap(), beatMenu(m), tap(m))
  const map = fieldTime(m)
  const area = timed(div('field-clip', map), (n) => {
    const scale = 100 / editor.view.zoom,
      width = val(m, 'time') * scaledTime(editor.session, m, 'time', tempo()) * scale
    const wait = val(b.amp, 'wait') * scale,
      start = val(m, 'seek') * 0.01
    n.style.clipPath = 'inset(0 0 0 ' + wait + '%)'
    map.style.left = wait - start * width + '%'
    map.style.width = width + '%'
  })
  const edit = row('time-values field-foot', pair(m, 'time'), fieldControls(m))
  const r = panel('time-row field-row', title, area, edit)
  r.dataset.module = m.id
  return r
}

const rows = (b) => [
  timeRow(b.amp, b),
  ...b.sources
    .filter(
      (m) =>
        (m.kind === 'field' || (m.kind === 'bank' && val(m, 'partials').points.length > 1)) &&
        val(m, 'clock') === 0
    )
    .map((m) => fieldRow(m, b))
]
function timeline() {
  const s = editor.session,
    down = s.group.filter((b) => !val(b.amp, 'gate')),
    up = s.group.filter((b) => val(b.amp, 'gate'))
  const block = div('timeline', axis(), ...down.flatMap(rows))
  if (up.length) block.append(head('time-sub', 'On release'), ...up.flatMap(rows))
  if (editor.view.showMod) {
    const envs = s.p.mods.filter((m) => {
      if (!envelopes.includes(m.kind)) return false
      const uses = paths(s.p, m.id)
      return !uses.length || uses.some((l) => !part(l.to)?.pad || part(l.to).pad === s.pad)
    })
    if (envs.length) {
      const title = live(head('time-sub', 'Modulation'), (n) => {
        n.hidden = envs.every(inputContour)
      })
      block.append(title, ...envs.map((m) => timeRow(m)))
    }
  }
  const add = row(
    'time-sub',
    menu('Add parallel part', partMenu, '+ Part'),
    envelopes.map((kind) =>
      short('Add a modulation ' + labels[kind].toLowerCase(), '+ ' + labels[kind], () => {
        editor.view.showMod = true
        addMod(kind)
      })
    )
  )
  block.append(add)
  return block
}

export { timeline, timeToolbar }
