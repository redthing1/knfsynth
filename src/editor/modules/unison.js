import { math } from '../../host/wasm/module.js'
import { stackControls } from '../../knf/patch/catalog.js'
import { div, row, span, short, pressed } from '../fabric/elements.js'
import { canvas } from '../fabric/plot.js'
import { clamp, incoming } from '../model/patch.js'
import { editor, signal, val } from '../workspace/context.js'
import { pair, number, drag } from '../workspace/controls.js'
import { live, activePlot, refresh } from '../workspace/live.js'
import { read } from '../workspace/readout.js'

const pitchScale = Math.log1p(stackControls.detune.max / 2)
const xRadius = 0.43,
  yRadius = 0.38
const fields = Object.keys(stackControls)
const height = (cents) => (Math.sign(cents) * Math.log1p(Math.abs(cents) / 2)) / pitchScale
const cents = (y) => 2 * Math.expm1(clamp(y) * pitchScale)

function image(m) {
  const plot = canvas(
    'Drag out for stereo width, up or down for detune · ticks show phase',
    'unison'
  )
  const axis = plot.trace('gate-line')
  axis('M180 0V100M0 50H360')
  plot.append(span('ear left', 'L'), span('ear right', 'R'))
  const markers = []
  let positions = []
  let previous
  const paint = (info) => {
    const settings = { kind: m.kind }
    for (const key of fields) settings[key] = signal(m, key, info?.controls)
    if (previous && fields.every((k) => previous[k] === settings[k])) return
    previous = settings
    const voices = math.unison(settings)
    positions = voices
    plot.text(voices.length === 1 ? '' : '±' + +settings.detune.toFixed(1) + ' ct')
    for (const [i, voice] of voices.entries()) {
      if (!markers[i]) {
        const dot = span('placement')
        dot.setAttribute('aria-hidden', 'true')
        markers.push(dot)
        plot.append(dot)
      }
      const dot = markers[i]
      dot.hidden = false
      dot.style.left = (0.5 + voice.pan * xRadius) * 100 + '%'
      dot.style.top = (0.5 - height(voice.cents) * yRadius) * 100 + '%'
      dot.style.transform = 'translate(-50%,-50%) rotate(' + voice.phase + 'turn)'
    }
    for (let i = voices.length; i < markers.length; ++i) markers[i].hidden = true
  }
  live(plot, () => paint())
  if (incoming(editor.session.p, m.id).some((l) => Object.hasOwn(stackControls, l.key)))
    activePlot(plot, m, paint)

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
          y = 0.5 - height(v.cents) * yRadius
        const d = Math.hypot((p.x - x) * p.w, (p.y - y) * p.h)
        if (d < distance) {
          nearest = i
          distance = d
        }
      }
      const offset = {
        detune: val(m, 'detune') - settings.detune,
        stereo: val(m, 'stereo') - settings.stereo
      }
      if (nearest < 0) return { offset }
      const voice = positions[nearest]
      const size = math.unison({ kind: m.kind, unison: positions.length, detune: 1, stereo: 100 })[
        nearest
      ]
      return { voice, size, offset }
    },
    (q, { voice, size, offset }) => {
      if (voice && !q.dx && !q.dy) return
      if (val(m, 'unison') === 1) editor.session.update(m, 'unison', 3)
      const dx = q.dx / xRadius,
        dy = -q.dy / yRadius
      const x = size?.pan ? (voice.pan + dx) / size.pan : (q.x - 0.5) / xRadius
      const y = size?.cents ? height(voice.cents) + dy : (0.5 - q.y) / yRadius
      const width = quantize('stereo', Math.abs(x) * 100 + offset.stereo)
      const tune = quantize(
        'detune',
        cents(Math.abs(y)) / Math.abs(size?.cents || 1) + offset.detune
      )
      editor.session.update(m, 'stereo', width)
      editor.session.update(m, 'detune', tune)
      read(m.name + ' · Unison', '±' + tune + ' ct · ' + width + '%')
    }
  )
}

function body(m) {
  return row(
    'module-content stack-content',
    div('display', image(m)),
    div('parameters', pair(m, 'detune'), pair(m, 'scatter'), pair(m, 'stereo'))
  )
}

// the oscillator stays in place. leave level, tone and routing in reach
// while comparing its spread with the underlying wave.
export function unison(m) {
  const state = (editor.view.together || editor.view).stacks
  const count = span('stack-count')
  const toggle = short(
    'Unison · ' + m.name,
    [span('stack-name', 'Unison'), count],
    () => switchTo(!state.has(m.id)),
    'key stack-tab'
  )
  const voices = number(m, 'unison', { arrows: true, format: (n) => '×' + n })
  const tab = row('stack-head', toggle, voices)
  let stack, main
  function update() {
    const n = val(m, 'unison')
    const on = state.has(m.id)
    count.hidden = on
    voices.hidden = !on
    count.textContent = '×' + n
    tab.classList.toggle('stacked', n > 1)
    toggle.title =
      m.name +
      ' · ' +
      n +
      (n === 1 ? ' voice' : ' voices') +
      ' · ' +
      (on ? 'Return to source' : 'Edit unison')
    pressed(toggle, on)
  }
  live(tab, update)
  function switchTo(on) {
    if (on) {
      state.add(m.id)
      if (!stack) {
        stack = body(m)
        main.after(stack)
      }
    } else state.delete(m.id)
    main.hidden = on
    if (stack) stack.hidden = !on
    update()
    refresh()
  }
  function mount(card, content) {
    main = content
    card.showField = (key) => {
      if (Object.hasOwn(stackControls, key)) switchTo(true)
      else if (main.querySelector('[data-knob="' + m.id + '.' + key + '"]')) switchTo(false)
    }
    if (state.has(m.id)) switchTo(true)
    else update()
  }
  return { tab, mount }
}
