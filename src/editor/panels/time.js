import { math } from '../../host/wasm/module.js'
import { envelopes, labels, inputContour, songContour } from '../../knf/patch/catalog.js'
import { contourControls } from '../modules/contour.js'
import { menu } from '../fabric/controls.js'
import { div, span, row, head, panel, gap, pressed, short, cmd } from '../fabric/elements.js'
import { fmt, ms } from '../fabric/parameter.js'
import { canvas, curve, fill } from '../fabric/plot.js'
import { paths } from '../model/patch.js'
import { scaledTime } from '../model/timing.js'
import { layerKeys } from './layers.js'
import { envelope } from '../modules/envelope.js'
import { fieldTime, fieldControls } from '../modules/field.js'
import { partMenu, addMod } from '../workspace/actions.js'
import { beatMenu } from '../modules/beats.js'
import { part, val, tint, editor, tempo } from '../workspace/context.js'
import { pair, number, power, source } from '../workspace/controls.js'
import { solo, tap } from '../workspace/listening.js'
import { live, timed, trackScan } from '../workspace/live.js'
import { openDrawing, open, setView } from '../workspace/navigation.js'
import { timeGraph } from './time_graph.js'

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

function axis(layers) {
  const scale = div('ruler')
  for (let i = 0; i <= 8; i++) {
    const t = span('tick', i === 0 ? '0' : ms((editor.view.zoom * i) / 8))
    t.style.left = i * 12.5 + '%'
    scale.append(t)
  }
  return row(
    'time-row axis',
    layers?.all ?? span('timeline-name', 'At trigger'),
    scale,
    span('time-values', 'Base envelope')
  )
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

function timeRow(m, b, layers) {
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
    : div(
        'timeline-name time-amp',
        row('', power(b), name, gap(), solo(b)),
        layers?.forPart(b) ?? envelope.duration(m)
      )
  const contour = m.kind === 'contour'
  const values = contour ? div('time-values', contourControls(m)) : timeValues(m, layers)
  const r = panel('time-row', title, contour ? contourTime(m) : timeGraph(m, b), values)
  r.dataset.module = m.id
  if (mod) tint(r, m)
  if (contour)
    live(r, (n) => {
      n.hidden = inputContour(m)
    })
  return r
}

function timeValues(m, layers) {
  const field = (key) =>
    number(m, key, {
      format: (v) => (key === 's' ? Math.round(v) + '%' : v < 100 ? fmt(v) + ' ms' : ms(v))
    })
  const stages = ['a', 'd', 's', 'r']
  if (!layers)
    return row(
      'time-values',
      ['wait', ...stages].map((k) =>
        div('time-value', span('', k === 'wait' ? 'Start' : k.toUpperCase()), field(k))
      )
    )
  const cell = (label, n) => row('layer-value', span('', label), n)
  return div(
    'time-values layer-values',
    row(
      '',
      cell('Start', field('wait')),
      cell('Hold', number(m, 'length', { format: (v) => (v ? ms(v) : 'Auto') })),
      cell('Scale', number(m, 'duration'))
    ),
    row(
      '',
      stages.map((k) => cell(k.toUpperCase(), field(k)))
    )
  )
}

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

const rows = (b, layers) => [
  timeRow(b.amp, b, layers),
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
  const layers = s.kit && s.group.length > 1 ? layerKeys(s) : undefined
  const partRows = (b) => rows(b, layers)
  const block = div(
    layers ? 'timeline layered' : 'timeline',
    axis(layers),
    ...down.flatMap(partRows)
  )
  if (up.length) block.append(head('time-sub', 'On release'), ...up.flatMap(partRows))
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
