import { math } from '../../host/wasm/module.js'
import { stackControls, stackTunes, waveSpread } from '../../knf/patch/catalog.js'
import { cmd, div, gap, row, span } from '../fabric/elements.js'
import { onContext, openCommands } from '../fabric/menu.js'
import { canvas } from '../fabric/plot.js'
import { clamp } from '../model/patch.js'
import { clearTuning, tunedVoice } from '../model/stack.js'
import { editor, signal, val, stackSelection } from '../workspace/context.js'
import { choice, pair, drag, fader, number, segments } from '../workspace/controls.js'
import { live, activePlot, cursor, refresh } from '../workspace/live.js'
import { listenAcross } from '../workspace/listen_path.js'
import { followSelection } from '../workspace/listening.js'
import { read } from '../workspace/readout.js'
import { scanMap } from './table/scan.js'
import { phaseSetting } from './tuning.js'
import { stackWaves, waveMenu } from './stack_waves.js'
import { stackTuning } from './stack_tuning.js'

const resolution = 0.25
const pitchScale = Math.log1p(stackControls.detune.max / resolution)
const xRadius = 0.43,
  yRadius = 0.38
const fields = Object.keys(stackControls)
const extent = (cents) => Math.log1p(cents / resolution) / pitchScale
const cents = (y) => resolution * Math.expm1(clamp(y) * pitchScale)

// the outside pair has more travel at close tunings. keep the scale linear
// between those two voices so equal spacing also looks equal.
function height(pitch, range) {
  const limit = Math.max(Math.abs(pitch), range)
  return limit ? (pitch / limit) * extent(limit) : 0
}

export function phaseStart(m) {
  const mode = choice(m, 'restart', { arrows: false })
  return row('pair phase-start', span('pair-name', 'Start'), gap(), mode)
}

function image(m) {
  const plot = canvas('Stereo ↔ · Detune ↕ · Inner dots set spacing · M to listen', 'unison')
  const axis = plot.trace('gate-line')
  axis('M180 0V100M0 50H360')
  plot.append(span('ear left', 'L'), span('ear right', 'R'))
  const markers = [],
    pitches = []
  let positions = []
  let previous, launch, origin
  let playing = false
  const stems = plot.trace('wanders')
  const current = () => stackSelection(m)?.i
  function select(slot) {
    if (slot === current() || positions.length < 2) return
    stackSelection(m).i = slot
    followSelection(m, 'member')
    refresh()
  }

  // keep the hit target on the fixed dot, even as its pitch wanders.
  function nearest(x, y, limit = Infinity) {
    const w = plot.clientWidth,
      h = plot.clientHeight
    let selected = -1
    for (const [i, voice] of positions.entries()) {
      const distance = Math.hypot((voice.x - x) * w, (voice.y - y) * h)
      if (distance < limit) {
        selected = i
        limit = distance
      }
    }
    return selected
  }
  const listen = listenAcross(plot, m, 'member', {
    current,
    select,
    at: (x, y) => positions[nearest(x, y)]?.slot ?? current(),
    order: () =>
      positions
        .slice()
        .sort((a, b) => a.x - b.x || a.y - b.y)
        .map((v) => v.slot)
  })

  function arrange(settings) {
    previous = settings
    const voices = math.unison(settings)
    if (positions.length !== voices.length) listen(voices.length > 1)
    positions = voices
    plot.classList.toggle('crowded', voices.length > 9)
    plot.text(voices.length === 1 ? '' : '±' + +settings.detune.toFixed(1) + ' ct')
    for (const [i, voice] of voices.entries()) {
      if (!markers[i]) {
        const dot = span('placement')
        dot.setAttribute('aria-hidden', 'true')
        const pitch = span('drifting')
        pitch.hidden = true
        markers.push(dot)
        pitches.push(pitch)
        plot.append(dot, pitch)
      }
      const dot = markers[i]
      dot.hidden = false
      dot.style.setProperty('--voice-weight', voice.weight)
      pitches[i].style.setProperty('--voice-weight', voice.weight)
      voice.x = 0.5 + voice.pan * xRadius
      voice.y = 0.5 - height(voice.cents, settings.detune) * yRadius
      dot.style.left = voice.x * 100 + '%'
      dot.style.top = voice.y * 100 + '%'
      dot.classList.toggle('chosen', voice.slot === current())
    }
    for (let i = voices.length; i < markers.length; ++i) {
      markers[i].hidden = pitches[i].hidden = true
    }
  }

  function paint(info) {
    playing = !!info
    const settings = { kind: m.kind }
    for (const key of fields) settings[key] = signal(m, key, info?.controls)
    const moved = !previous || fields.some((k) => previous[k] !== settings[k])
    if (moved) arrange(settings)

    const phase = signal(m, 'phase', info?.controls) * 0.01
    const played = info?.launch?.[m.id]
    // adding a member during a note invalidates the old launch order.
    const next = played?.length === positions.length ? played : null
    const same = launch === next || next?.every((v, i) => v === launch?.[i])
    if (!moved && phase === origin && same) return

    launch = next
    origin = phase
    plot.classList.toggle('struck', !!launch)
    for (const [i, voice] of positions.entries()) {
      const angle = launch?.[i] ?? phase + voice.phase
      markers[i].style.transform = 'translate(-50%,-50%) rotate(' + angle + 'turn)'
    }
  }
  live(plot, () => {
    if (!playing) paint()
    for (const [i, voice] of positions.entries())
      markers[i].classList.toggle('chosen', voice.slot === current())
  })
  activePlot(plot, m, paint)
  cursor(plot, (info, elapsed) => {
    if (!previous) return
    const at = info?.cursor?.[m.id]
    if (at == null || !previous.wander) {
      for (const pitch of pitches) pitch.hidden = true
      stems('')
      return
    }
    const voices = math.unison(previous, at + elapsed * previous.wanderRate * 0.001)
    let lines = ''
    for (const [i, v] of voices.entries()) {
      const pitch = pitches[i]
      pitch.hidden = !v.weight
      if (pitch.hidden) continue
      pitch.style.left = markers[i].style.left
      const y = (0.5 - height(v.cents, previous.detune) * yRadius) * 100
      pitch.style.top = y + '%'
      const x = positions[i].x * 360
      const start = positions[i].y * 100
      lines += 'M' + x + ' ' + start + 'V' + y
    }
    stems(lines)
  })

  gesture(plot, m, (x, y) => {
    const i = nearest(x, y, 11)
    const voice = positions[i]
    if (voice) select(voice.slot)
    return { settings: previous, voice, i }
  })
  return plot
}

function quantize(key, value) {
  const { min, max } = stackControls[key]
  return Math.round(clamp(value, min, max) * 10) / 10
}

function gesture(plot, m, drawing) {
  drag(
    plot,
    'Spread ' + m.name,
    (p) => {
      // keep an inner voice under the pointer. a drag in empty space places
      // the outer pair directly. clicking a dot alone leaves the sound intact.
      const { settings, voice, i } = drawing(p.x, p.y)
      if (!settings) return false
      const offset = {
        detune: val(m, 'detune') - settings.detune,
        stereo: val(m, 'stereo') - settings.stereo,
        spacing: val(m, 'spacing') - settings.spacing
      }
      if (!voice) return { offset }
      const size = math.unison({ ...settings, detune: 1, stereo: 100 })[i]
      const inner = Math.abs(size.pan) < 1 && size.pan !== 0 && settings.detune > 0
      return { voice, size, offset, inner, range: settings.detune }
    },
    (q, { voice, size, offset, inner, range }) => {
      const move = q.travel()
      if (voice && !move.stepX && !move.stepY) return
      if (val(m, 'unison') === 1) editor.session.update(m, 'unison', 3)
      const dx = move.dx / xRadius,
        dy = -move.dy / yRadius
      const x = size?.pan ? (voice.pan + dx) / size.pan : (q.x - 0.5) / xRadius
      const y = size?.cents ? height(voice.cents, range) + dy : (0.5 - q.y) / yRadius
      const width = quantize('stereo', Math.abs(x) * 100 + offset.stereo)
      const key = inner ? 'spacing' : 'detune'
      const pitch = inner
        ? math.unisonSpacing(Math.abs(size.pan), (y * Math.sign(size.cents)) / extent(range))
        : cents(Math.abs(y)) / Math.abs(size?.cents || 1)
      const tune = quantize(key, pitch + offset[key])
      if (move.stepX || !voice) editor.session.update(m, 'stereo', width)
      if (move.stepY || !voice) editor.session.update(m, key, tune)
      read(
        m.name + ' · Unison',
        (inner ? 'Spacing ' + tune + '%' : '±' + tune + ' ct') + ' · ' + width + '%'
      )
    }
  )
}

function placement(m) {
  const display = div('display')
  if (m.kind !== 'table') {
    display.append(image(m))
    return display
  }
  display.append(div('voice-positions', image(m), scanMap(m, 'unison')))
  const multi = val(m, 'cycles').rows.length > 1
  const spread = (axis) => pair(m, 'spread' + axis, [span('spread-label', 'Spread '), axis])
  display.append(row('spread-pairs', spread('X'), multi && spread('Y')))
  return display
}

export function unison(m) {
  const state = editor.view.frames
  const id = m.id + '.unison'
  const spread = placement(m)
  const weight = div(
    'voice-weight',
    span('', 'Outer'),
    fader(m, 'weight', { caption: '' }),
    span('', 'Inner')
  )
  const tabs = ['Spread', 'Tune']
  if (m.kind === 'osc') tabs.push('Waves')
  const mode = segments('Unison view', tabs, tabs[0], (_, i) => show(i))
  const voices = number(m, 'unison', { arrows: true, format: (n) => '×' + n })
  const controls = [phaseStart(m), phaseSetting(m), pair(m, 'scatter'), pair(m, 'wanderRate')]
  const fields = div('parameters', row('stack-mode', mode, voices), ...controls)
  const body = row('module-content stack-content', spread, weight, fields)
  const pages = [{ scale: spread, controls }]
  const tuneTab = mode.children[1]
  tuneTab.title = 'Semitones · Shift for precision'
  live(tuneTab, (tab) => {
    tab.classList.toggle('tuned', !!tunedVoice(editor.session, m))
  })
  onContext(tuneTab, (_, point) =>
    openCommands(
      tuneTab,
      m.name,
      [cmd('Reset all intervals', () => clearTuning(editor.session, m))],
      point
    )
  )

  const shapes = Object.keys(waveSpread)
  const hasSpan = () =>
    shapes.some((key) => val(m, key) || editor.session.targets.has(m.id + '.' + key))
  if (mode.children[2]) {
    const waves = mode.children[2]
    waveMenu(waves, m)
    waves.title = 'Spread wave and warp across voices'
    live(waves, (tab) => tab.classList.toggle('tuned', hasSpan()))
  }

  function show(i, key) {
    state[id] = { mode: tabs[i].toLowerCase(), i: stackSelection(m)?.i ?? 1 }
    if (!pages[i]) {
      const page = i === 1 ? stackTuning(m) : stackWaves(m)
      pages[i] = page
      weight.before(page.scale)
      fields.append(...page.controls)
    }
    mode.parameter.set(i, true)
    pages.forEach(({ scale, controls }, index) => {
      scale.hidden = index !== i
      for (const control of controls) control.hidden = scale.hidden
    })
    pages[i].show?.(key)
    refresh()
  }

  body.showField = (key) => {
    if (stackTunes.includes(key)) show(1, key)
    else if (shapes.includes(key)) show(2)
    else if (['phase', 'restart', 'scatter', 'wanderRate', 'spreadX', 'spreadY'].includes(key))
      show(0)
  }
  const view = stackSelection(m)
  if (view) {
    const i = tabs.findIndex((tab) => tab.toLowerCase() === view.mode)
    if (i > 0) show(i)
  } else {
    const tuned = tunedVoice(editor.session, m)
    if (tuned) show(1, tuned)
    else if (mode.children[2] && hasSpan()) show(2)
    else show(0)
  }
  return body
}
