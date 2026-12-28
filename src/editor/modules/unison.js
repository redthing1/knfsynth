import { math } from '../../host/wasm/module.js'
import { stackControls } from '../../knf/patch/catalog.js'
import { div, row, span } from '../fabric/elements.js'
import { canvas } from '../fabric/plot.js'
import { clamp } from '../model/patch.js'
import { editor, signal, val } from '../workspace/context.js'
import { pair, knob, drag, segments } from '../workspace/controls.js'
import { live, activePlot, cursor, refresh } from '../workspace/live.js'
import { scanMap } from './table/scan.js'
import { read } from '../workspace/readout.js'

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

function image(m) {
  const plot = canvas(
    'Drag across for stereo · Drag up or down for detune, inner dots for spacing · ticks show phase',
    'unison'
  )
  const axis = plot.trace('gate-line')
  axis('M180 0V100M0 50H360')
  plot.append(span('ear left', 'L'), span('ear right', 'R'))
  const markers = [],
    pitches = []
  let positions = []
  let previous
  const stems = plot.trace('wanders')
  const paint = (info) => {
    const settings = { kind: m.kind }
    for (const key of fields) settings[key] = signal(m, key, info?.controls)
    if (previous && fields.every((k) => previous[k] === settings[k])) return
    previous = settings
    const voices = math.unison(settings)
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
      dot.style.left = (0.5 + voice.pan * xRadius) * 100 + '%'
      dot.style.top = (0.5 - height(voice.cents, settings.detune) * yRadius) * 100 + '%'
      dot.style.transform = 'translate(-50%,-50%) rotate(' + voice.phase + 'turn)'
    }
    for (let i = voices.length; i < markers.length; ++i) {
      markers[i].hidden = pitches[i].hidden = true
    }
  }
  live(plot, () => paint())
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
      pitch.hidden = false
      pitch.style.left = markers[i].style.left
      const y = (0.5 - height(v.cents, previous.detune) * yRadius) * 100
      pitch.style.top = y + '%'
      const x = (0.5 + v.pan * xRadius) * 360
      const start = (0.5 - height(positions[i].cents, previous.detune) * yRadius) * 100
      lines += 'M' + x + ' ' + start + 'V' + y
    }
    stems(lines)
  })

  gesture(plot, m, () => ({ positions, settings: previous }))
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
      const { positions, settings } = drawing()
      if (!settings) return false
      let nearest = -1,
        distance = 11
      for (const [i, v] of positions.entries()) {
        const x = 0.5 + v.pan * xRadius,
          y = 0.5 - height(v.cents, settings.detune) * yRadius
        const d = Math.hypot((p.x - x) * p.w, (p.y - y) * p.h)
        if (d < distance) {
          nearest = i
          distance = d
        }
      }
      const offset = {
        detune: val(m, 'detune') - settings.detune,
        stereo: val(m, 'stereo') - settings.stereo,
        spacing: val(m, 'spacing') - settings.spacing
      }
      if (nearest < 0) return { offset }
      const voice = positions[nearest]
      const size = math.unison({ ...settings, detune: 1, stereo: 100 })[nearest]
      const inner = Math.abs(size.pan) < 1 && size.pan !== 0 && settings.detune > 0
      return { voice, size, offset, inner, range: settings.detune }
    },
    (q, { voice, size, offset, inner, range }) => {
      if (voice && !q.dx && !q.dy) return
      if (val(m, 'unison') === 1) editor.session.update(m, 'unison', 3)
      const scale = q.ev.shiftKey ? 0.1 : 1
      const dx = (q.dx * scale) / xRadius,
        dy = (-q.dy * scale) / yRadius
      const x = size?.pan ? (voice.pan + dx) / size.pan : (q.x - 0.5) / xRadius
      const y = size?.cents ? height(voice.cents, range) + dy : (0.5 - q.y) / yRadius
      const width = quantize('stereo', Math.abs(x) * 100 + offset.stereo)
      const key = inner ? 'spacing' : 'detune'
      const pitch = inner
        ? math.unisonSpacing(Math.abs(size.pan), (y * Math.sign(size.cents)) / extent(range))
        : cents(Math.abs(y)) / Math.abs(size?.cents || 1)
      const tune = quantize(key, pitch + offset[key])
      if (q.dx || !voice) editor.session.update(m, 'stereo', width)
      if (q.dy || !voice) editor.session.update(m, key, tune)
      read(
        m.name + ' · Unison',
        (inner ? 'Spacing ' + tune + '%' : '±' + tune + ' ct') + ' · ' + width + '%'
      )
    }
  )
}

function body(m) {
  const display = div('display')
  if (m.kind === 'table') {
    display.append(div('voice-positions', image(m), scanMap(m, 'unison')))
    const multi = val(m, 'cycles').rows.length > 1
    display.append(row('spread-pairs', pair(m, 'spreadX'), multi && pair(m, 'spreadY')))
  } else display.append(image(m))
  return row(
    'module-content stack-content',
    display,
    div('parameters', pair(m, 'unison', 'Voices', true), pair(m, 'scatter'), pair(m, 'wanderRate'))
  )
}

// keep the level and the connection in place while editing the voices.
// deep links from a macro or a modulation route open the right controls.
export function unison(m) {
  const state = (editor.view.together || editor.view).stacks
  const pages = [
    { name: 'Tone · ' + m.name, text: 'Tone' },
    { name: 'Unison · ' + m.name, text: 'Unison' }
  ]
  const tab = segments('Edit ' + m.name, pages, pages[Number(state.has(m.id))].name, (_, i) =>
    show(i === 1)
  )
  tab.classList.add('tone-pages')
  const count = span('stack-count')
  tab.lastChild.append(count)
  live(tab, () => {
    const n = val(m, 'unison')
    count.textContent = '×' + n
    tab.lastChild.title = m.name + ' · ' + n + (n === 1 ? ' voice' : ' voices')
  })

  const shared = (key) => key === 'level' || key === 'depth'
  let tone, stack, strip, toneDials, stackDials
  function show(on) {
    if (on) {
      state.add(m.id)
      if (!stack) {
        stack = body(m)
        tone.after(stack)
        stackDials = ['detune', 'spacing', 'wander', 'stereo', 'width'].map((k) => knob(m, k))
        strip.prepend(...stackDials)
      }
    } else state.delete(m.id)
    tone.hidden = on
    for (const n of toneDials) n.hidden = on
    if (stack) {
      stack.hidden = !on
      for (const n of stackDials) n.hidden = !on
    }
    refresh()
  }

  function mount(card, content, dials, controls) {
    tone = content
    strip = dials
    toneDials = controls
    card.showField = (key) => {
      if (['width', 'spreadX', 'spreadY'].includes(key) || Object.hasOwn(stackControls, key))
        tab.parameter.set(1)
      else if (!shared(key)) tab.parameter.set(0)
    }
    if (state.has(m.id)) show(true)
  }
  return { tab, mount, shared }
}
