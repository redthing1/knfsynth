import { div, icon, mark, row, short, span } from '../../fabric/elements.js'
import { canvas } from '../../fabric/plot.js'
import { clamp } from '../../model/patch.js'
import { blend, cycleScale } from '../../model/wavetable.js'
import { betweenFrames } from '../../workspace/context.js'
import { drag } from '../../workspace/controls.js'
import { listenAcross } from '../../workspace/listen_path.js'
import { followSelection } from '../../workspace/listening.js'
import { live, refresh } from '../../workspace/live.js'
import { frameData, grid, select } from './actions.js'
import { cycleTrace } from './spectrum.js'

const percent = (at) => +(at * 100).toFixed(2) + '%'

export function transitionEditor(m, v) {
  const current = () => betweenFrames(m)
  const plot = canvas('Drag to sweep · Hold M to listen', 'cycle-between bipolar')
  const a = cycleTrace(plot, 'cycle-guide')
  const b = cycleTrace(plot, 'cycle-guide')
  const wave = cycleTrace(plot)
  const thumb = span('blend-thumb')
  const steps = Array.from({ length: 5 }, () => canvas('', 'blend-step'))
  const traces = steps.map((step) => cycleTrace(step))
  const track = mark(div('blend-track', ...steps, thumb), 'Sweep between frames · M to listen')
  track.tabIndex = 0
  track.setAttribute('role', 'slider')
  const previous = icon('Previous transition', 'prev', () => select(m, current().left - 1))
  const next = icon('Next transition', 'next', () => select(m, current().left + 1))
  const from = short('Preview left endpoint', '', () => move(0), 'flat')
  const to = short('Preview right endpoint', '', () => move(1), 'flat')
  const bar = row('blend-sweep', previous, from, track, to, next)
  const centre = short('Halfway between frames', 'Midpoint', () => move(0.5), 'key blend-centre')
  const at = span('blend-position')
  const pair = span('frame-number')
  const body = div('blend-editor', div('cycle-window', plot), bar)

  function move(value) {
    const t = clamp(value)
    const pair = current()
    if (!pair || pair.t === t) return
    v.fraction = t
    followSelection(m, 'frame')
    refresh()
  }

  for (const target of [plot, track]) {
    drag(
      target,
      '',
      () => {
        track.focus({ preventScroll: true })
        return { start: current().t }
      },
      (p) => move(p.x),
      (cancel, state) => {
        if (cancel) move(state.start)
      }
    )
    listenAcross(target, m, 'frame', {
      current: () => current().t,
      select: move,
      at: (x) => x,
      step: (value, dir) => clamp(value + dir * 0.01)
    })
  }
  track.addEventListener('keydown', (e) => {
    const delta = e.shiftKey ? 0.001 : 0.01
    const t = current().t
    const target = { ArrowLeft: t - delta, ArrowRight: t + delta, Home: 0, End: 1 }[e.key]
    if (target == null) return
    e.preventDefault()
    e.stopPropagation()
    move(target)
  })

  let last
  live(body, () => {
    const p = current()
    if (!p) return
    const left = p.from.samples,
      right = p.to.samples
    const kind = grid(m).blend
    const changed = !last || last.mode !== kind || last.first !== left || last.second !== right
    if (
      !changed &&
      last.index === p.left &&
      last.start === p.from.at &&
      last.end === p.to.at &&
      last.t === p.t
    )
      return
    last = {
      mode: kind,
      first: left,
      second: right,
      index: p.left,
      start: p.from.at,
      end: p.to.at,
      t: p.t
    }

    // The strip depends on the two endpoints, never on the moving cursor.
    if (changed) {
      const samples = traces.map((_, i) =>
        blend([p.from, p.to], p.from.at + ((p.to.at - p.from.at) * i) / (traces.length - 1), kind)
      )
      const scale = Math.max(...samples.map((x) => cycleScale(x)))
      traces.forEach((trace, i) => trace(samples[i], scale))
    }

    const samples = blend([p.from, p.to], p.at, kind)
    const scale = Math.max(cycleScale(left), cycleScale(right), cycleScale(samples))
    a(left, scale)
    b(right, scale)
    wave(samples, scale)

    pair.textContent = p.left + 1 + ' → ' + (p.left + 2)
    at.textContent = percent(p.at)
    previous.disabled = p.left === 0
    next.disabled = p.left + 2 === frameData(m).length
    from.textContent = percent(p.from.at)
    to.textContent = percent(p.to.at)
    thumb.style.left = percent(p.t)
    track.setAttribute('aria-valuenow', +(p.t * 100).toFixed(2))
    track.setAttribute('aria-valuetext', percent(p.at) + ' in row')
  })
  return { body, pair, at, centre }
}
