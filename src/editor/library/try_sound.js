import { defs } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { div, span, row, short, icon, cmd, textButton as viewButton } from '../fabric/elements.js'
import { midi } from '../fabric/parameter.js'
import { symbol } from '../fabric/symbols.js'
import { patternFit } from '../model/pattern_fit.js'
import { transport } from './transport.js'
import { editor } from '../workspace/context.js'
import { phrase } from './phrase.js'

function address(m) {
  return m.kind === 'pad' ? m.name + ' · ' + midi(m.key) : m.name
}

function assignment(seq, route, redraw) {
  const { source, targets, to } = route
  const button = menu(
    'Assign ' + source.name,
    () => [
      ...targets.map((m) => cmd(address(m), () => choose(m))),
      cmd('Skip', () => choose(null))
    ],
    span('library-name', to ? address(to) : to === null ? 'Skip' : 'Assign…')
  )
  button.append(symbol('down'))
  button.classList.toggle('unassigned', to === undefined)

  function choose(next) {
    route.to = next
    redraw(source.id)
  }

  button.dataset.assign = source.id
  const label = span('library-name', address(source))
  label.title = label.textContent
  return div(
    'try-route',
    label,
    phrase.strikes(seq, source),
    span('try-count', String(route.count)),
    symbol('right'),
    button
  )
}

export function trySound(close) {
  const s = editor.session
  const source = s.p
  const seq = source.seq
  const tools = row('library-tools')
  const details = div('try-content')
  const status = span('library-map')
  const skip = short('Skip unassigned rows', 'Skip unassigned', skipMissing, 'flat')
  const use = viewButton('Use on ' + (s.active ? 'B' : 'A'), accept)
  const preview = transport(close, use)
  const assignments = new Map()
  let patch, fit, result
  let shift = 0

  function hear() {
    const changed = patch !== source || shift !== 0 || fit?.rows.some((r) => r.source !== r.to)
    const candidate = result && changed ? result.patch : null
    const allowed = !!candidate && !result.missing.length && !!candidate.seq.events.length
    preview.select(candidate, allowed, true)
  }

  function accept() {
    if (use.disabled || !result) return
    try {
      preview.commit(() => {
        if (patch === source)
          s.arrange('Change pattern', (p) => {
            p.seq = result.patch.seq
          })
        else s.useSound(result.patch)
      })
    } catch (error) {
      report(error.message, true)
    }
  }

  function report(message, error = false) {
    status.textContent = status.title = message
    status.classList.toggle('error', error)
  }

  function octave() {
    const keys = seq.events.map((e) => e.key + shift)
    const { min, max } = defs.event.key
    const down = icon('One octave down', 'minus', () => move(-12))
    const up = icon('One octave up', 'plus', () => move(12))
    down.disabled = Math.min(...keys) - 12 < min
    up.disabled = Math.max(...keys) + 12 > max
    const middle = short(
      'Reset pitch',
      (shift > 0 ? '+' : '') + shift + ' st',
      () => move(-shift),
      'flat'
    )
    function move(amount) {
      shift += amount
      tools.replaceChildren(octave())
      refresh()
    }
    return row('try-octave', down, middle, up)
  }

  function skipMissing() {
    for (const route of result.missing) route.to = null
    refresh()
  }

  function refresh(focus) {
    skip.hidden = true
    result = null
    const scroll = focus ? details.scrollTop : 0
    const nodes = []
    try {
      result = fit.build(shift)
      const { patch: next, missing, skipped } = result
      const n = next.seq.events.length
      if (!s.kit) nodes.push(...phrase.layers(next))
      if (!n) {
        report('Assign a pad to hear this kit', true)
      } else if (missing.length) {
        skip.hidden = false
        const unit = missing.length === 1 ? ' row' : ' rows'
        report(
          (s.kit ? n + ' / ' + seq.events.length + ' hits · ' : '') +
            missing.length +
            unit +
            ' left',
          true
        )
      } else {
        const count = (n === seq.events.length ? '' : n + ' / ') + seq.events.length
        const unit = s.kit ? (n === 1 ? ' hit' : ' hits') : n === 1 ? ' note' : ' notes'
        report(count + unit + (skipped ? ' · ' + skipped + ' holds skipped' : ''))
      }
    } catch (error) {
      report(error.message + ' · hearing original', true)
    }
    for (const route of fit.rows) {
      nodes.push(assignment(seq, route, refresh))
    }
    details.replaceChildren(...nodes)
    details.scrollTop = scroll
    if (focus)
      details.querySelector('[data-assign="' + focus + '"]')?.focus({ preventScroll: true })
    hear()
  }

  function select(choice) {
    if (!choice) {
      patch = result = null
      skip.hidden = true
      tools.replaceChildren()
      details.replaceChildren()
      report('')
      hear()
      return
    }
    patch = choice.patch
    const key = choice.entry.key + ':' + choice.side
    fit = assignments.get(key)
    if (!fit) {
      fit = patternFit(source, patch)
      assignments.set(key, fit)
    }
    if (!s.kit) tools.replaceChildren(octave())
    refresh()
  }

  return {
    tools,
    body: [details],
    status,
    secondary: [skip, preview.play, preview.original],
    accept: use,
    select,
    toggle: preview.toggle,
    dispose: preview.finish,
    enter: () => preview.play.focus()
  }
}
