import { limits } from '../../../knf/patch/catalog.js'
import { frameCount } from '../../../knf/patch/cycles.js'
import { menu, number } from '../../fabric/controls.js'
import { captureDrag } from '../../fabric/input.js'
import { div, head, el, row, span, gap, textButton, mark } from '../../fabric/elements.js'
import { Parameter } from '../../fabric/parameter.js'
import { canvas } from '../../fabric/plot.js'
import { TableCut, rowCounts } from '../../model/table_layout.js'
import { clamp } from '../../model/patch.js'
import { openAudio } from '../../workspace/audio_file.js'
import { editor } from '../../workspace/context.js'
import { segments } from '../../workspace/controls.js'
import { dialog } from '../../workspace/messages.js'
import { grid, replaceRows } from './actions.js'
import { cycleTrace, spectrum } from './spectrum.js'

function bounds(cut, changed) {
  if (cut.total < 2) return []
  const control = (name, initial, apply) =>
    new Parameter({
      name,
      min: 1,
      max: cut.total,
      step: 1,
      initial,
      change: (p) => {
        apply(p.value - 1)
        first.set(cut.first + 1, true)
        last.set(cut.last + 1, true)
        changed()
      }
    })
  const first = control('First frame', cut.first + 1, (i) => cut.from(i))
  const last = control('Last frame', cut.last + 1, (i) => cut.through(i))
  return ['From', number(first), 'to', number(last), span('table-total', 'of ' + cut.total)]
}

function preview(cut) {
  const plot = canvas('Cycle to play after loading', 'wave-choice bipolar')
  const trace = cycleTrace(plot)
  const right = cycleTrace(plot, 'cycle-guide')
  const map = spectrum()
  const cursor = span('scan-base')
  const across = mark(
    div('wave-strip', map.strip, cursor),
    'Drag to set the first frame'
  )
  let waves,
    index = 0
  function show(i) {
    index = clamp(i, 0, cut.width - 1)
    cursor.style.left = (100 * index) / Math.max(cut.width - 1, 1) + '%'
    trace(waves[index].samples)
    right(cut.channel === 'split' ? cut.read(cut.first + index, 'right') : null)
    plot.text(String(cut.first + index + 1))
  }
  function move(e) {
    const box = across.getBoundingClientRect()
    show(Math.round(((e.clientX - box.left) / box.width) * (cut.width - 1)))
  }
  across.onpointerdown = (e) => {
    if (e.button !== 0) return
    captureDrag(across, e)
    move(e)
  }
  across.onpointermove = (e) => {
    if (across.hasPointerCapture(e.pointerId)) move(e)
  }
  const paint = () => {
    waves = Array.from({ length: cut.width }, (_, i) => ({
      at: i / Math.max(1, cut.width - 1),
      samples: cut.read(cut.first + i, cut.channel === 'split' ? 'left' : cut.channel)
    }))
    map.paint(waves)
    show(index)
  }
  return { node: div('wave-preview', across, plot), paint, index: () => index }
}

function chooser(cut, original, finish) {
  const display = preview(cut)
  const total = span('table-total')
  const range = row('wave-range')
  const height = span('')
  const rows = menu(
    'Rows',
    () =>
      rowCounts(cut.width).map((n) => ({
        name: n + ' × ' + cut.width / n,
        current: n === cut.rows,
        action: () => {
          cut.rows = n
          arrange()
        }
      })),
    height,
    'key',
    'down'
  )
  const submit = textButton('Replace table')
  const append = textButton('Add rows', () => complete(true))
  const cancel = textButton('Cancel', () => panel.close(), 'flat')
  const channels = { left: 'Left', right: 'Right', sum: 'Mix', split: 'Two rows' }
  const field = (name, widget) => row('wave-field', span('', name), widget)
  const input =
    cut.source.channels === 2 &&
    segments('Channel', Object.values(channels), channels[cut.channel], (_, i) => {
      cut.channelMode(Object.keys(channels)[i])
      reset()
    })
  const periods = cut.sizes.map(String)
  const size =
    periods.length === 1
      ? span('', periods[0])
      : segments('Samples per cycle', periods, String(cut.size), (item) => {
          cut.period(+item)
          reset()
        })
  const form = el(
    'form',
    'table-load',
    head('', span('wave-title', cut.source.title), gap(), total),
    display.node,
    field('Cycle', size),
    input && field('Channel', input),
    range,
    row('wave-footer', cancel, gap(), append, submit)
  )
  submit.type = 'submit'
  const panel = dialog('Load wavetable', form)
  let result
  panel.addEventListener('close', () => finish(result), { once: true })

  function arrange() {
    height.textContent = cut.height + ' × ' + cut.count / cut.height
    rows.disabled = cut.channel === 'split' || cut.width < 2
    total.textContent = cut.count + (cut.count === 1 ? ' frame' : ' frames')
  }
  function update() {
    arrange()
    try {
      display.paint()
      submit.disabled = false
      append.hidden =
        frameCount(original) + cut.count > limits.tableFrames ||
        original.rows[0].frames[0].samples.length !== cut.size
      append.title = 'Space all rows evenly'
    } catch (e) {
      submit.disabled = true
      append.hidden = true
      total.textContent = e.message
    }
  }
  function reset() {
    range.replaceChildren(...bounds(cut, update), gap(), 'Rows', rows)
    update()
  }
  function complete(add) {
    result = { cut, add, index: display.index() }
    panel.close()
  }
  form.onsubmit = (e) => {
    e.preventDefault()
    if (!submit.disabled) complete(false)
  }
  reset()
}

export function loadTable(m, file) {
  return openAudio(
    m,
    file,
    ({ cut, add, index }) => {
      const data = cut.build()
      if (!add) return replaceRows(m, data, index)
      const source = grid(m)
      const rows = [...source.rows, ...data].map((r, i, list) => ({
        ...r,
        at: i / (list.length - 1)
      }))
      replaceRows(m, rows, index + frameCount(source), 'Add wavetable rows')
    },
    {
      read: editor.host.files.wavetable,
      choose: (source) => new Promise((resolve) => chooser(new TableCut(source), grid(m), resolve))
    }
  )
}
