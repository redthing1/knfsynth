import { $, $$ } from '../fabric/elements.js'
import { chain } from '../model/chain.js'
import { audioTypes, chainNodes, clamp } from '../model/patch.js'
import { liveInput, receivePaths } from '../model/receive.js'
import { editor, get, hasBand, part } from './context.js'
import { names, pathStep, subjectAt } from './subjects.js'
import { editorRegion, into } from './scroll.js'

const labels = [
  names,
  '[data-tap]',
  '[data-listen]',
  '[data-jump]',
  'button[data-lane]',
  'button[data-feed]',
  'button[data-join]',
  '.signal-label',
  '.path-name',
  '.feed-from',
  '.timeline-name > button.flat',
  '.pad-name'
].join(',')

export function listenLabel(label, source) {
  if (source) label.dataset.listen = source.id
  return label
}

// use the editor's ordinary selection, so the last thing heard is
// immediately ready to edit without writing into the drawing.
export function listenAcross(el, m, band, pick) {
  const multiple = Array.isArray(band)
  if (multiple) pick = { ...pick, outlets: band }
  // an overlay can temporarily replace what the graph underneath hears.
  const previous = el.listenAt
  const priorBand = el.dataset.band
  let hover
  function enable(on) {
    el.listenAt = on ? locate : previous
    el.classList.toggle('listen-across', !!el.listenAt)
    if (el.listenAt) el.dataset.listen = m.id
    else delete el.dataset.listen
    const outlet = on ? (multiple ? undefined : band) : previous && priorBand
    if (outlet) el.dataset.band = outlet
    else delete el.dataset.band
    if (!on) hover = null
  }
  el.addEventListener('pointermove', ({ clientX, clientY }) => {
    hover = { clientX, clientY }
  })
  function locate(point = hover) {
    if (Object.hasOwn(pick, 'value')) return pick
    if (!point) return { ...pick, value: pick.current() }
    const box = el.getBoundingClientRect()
    const x = clamp((point.clientX - box.left) / box.width)
    const y = clamp((point.clientY - box.top) / box.height)
    return { ...pick, value: pick.at(x, y) }
  }
  enable(true)
  return enable
}

function pointAt(target, position) {
  const label = target?.closest?.(labels)
  if (!label) return
  const { tap, listen, band, outlet } = label.dataset
  if (!tap && label.closest('dialog')) return
  const m = tap || listen ? get(tap || listen) : subjectAt(label).node
  if (!m || m.kind === 'wire') return
  if (m.kind === 'repeat') {
    if (!listen || label.disabled) return
  } else if (!audioTypes.has(m.kind) && m.kind !== 'part' && m.kind !== 'pad') return

  // a name follows the signal to the next stage. an explicit tap
  // can still pick a wet return or one component of a source.
  // The output name returns to the processed mix. An explicit tap on
  // All parts listens to the sum before shared effects.
  if (m.kind === 'main' && !tap) return { label, id: '', band: '' }
  const output = outlet && hasBand(m) ? outlet : ''
  const detail = label.listenAt?.(position)
  const insert = chain.isInsert(m) || m.kind === 'lane'
  const sender = liveInput(m)
  const before = sender
    ? { id: sender, band: '' }
    : insert
      ? { band: 'input', detail: undefined }
      : null
  return {
    label,
    id: m.id,
    band: detail?.outlets?.[detail.value] || band || output,
    detail,
    before: detail?.before ?? before
  }
}

// Keep the instrument that triggered the send while listening downstream.
// The shared return itself still includes every input and any ringing tails.
export function throughSend(s, send, node) {
  if (node?.kind === 'feed') return node
  if (!send) return
  const lane = s.byId.get(send.to)
  if (lane && (lane === node || chainNodes(lane.fx).includes(node))) return send
}

function sendStep(current, sender, direction) {
  if (!sender) return
  const { label, id } = current
  const { send, from } = sender
  if (direction < 0 && id === send.to) return from
  if (direction < 0 || id !== send.id) return
  const mixer = label.closest('.branch-row')
  if (mixer) return $('.return-strip .path-name', mixer)
  const branch = label.closest('.path-branch')
  if (branch) return $('.path-lane', branch)
}

// the visible rows include nested branches and their joins. a folded
// split is one step, just as it is on screen.
function acrossBranches({ label }, direction) {
  const card = label.closest('.module:is(.parallel, .groups)')
  if (!card) return
  const feed = label.closest('.feed-strip')
  if (feed) {
    const inputs = $$('.feed-from', feed.closest('.branch-row'))
    const index = inputs.findIndex((name) => feed.contains(name))
    return { next: pointAt(inputs[index + direction]) }
  }
  const row = label.closest('.return-strip[data-lane],.split-in,.return-mix')
  if (!row) return
  const steps = $$(
    ':scope > .split-in .monitor, .return-strip .path-name, :scope > .return-mix > .monitor',
    card
  ).filter((n) => n.offsetWidth)
  const i = steps.findIndex((n) => row.contains(n))
  if (i < 0) return
  return { next: pointAt(steps[i + direction]) }
}

function adjacent({ label, id }, direction) {
  const wire = label.closest('.wire-path')
  const strip =
    wire ||
    label.closest(
      '.desk-chain, .return-strip, .repeat-targets, .repeat-output, .port-select, .stack-lines, .wire-empty'
    ) ||
    label.closest('.inline-send')
  if (!strip) return

  // The headphones and Raw can repeat a signal already named in the row.
  // Follow the actual signal order, wherever the gesture started.
  const steps = new Map()
  for (const node of $$(wire ? '[data-listen]' : labels, strip)) {
    if (!node.offsetWidth || node.classList.contains('path-gap')) continue
    const point = pointAt(node)
    if (!point) continue
    const key = wire ? point.id : node
    if (!steps.has(key)) steps.set(key, point)
  }
  const start = [...steps.keys()].indexOf(wire ? id : label)
  if (start >= 0) return { strip, next: [...steps.values()][start + direction] }
}

function nextStep(current, sender, direction, across) {
  const paired = !across && sendStep(current, sender, direction)
  if (paired) return { next: pointAt(paired) }
  const row = pathStep(current.label, direction, !across)
  if (row) return { next: pointAt(row.target) }
  return (across ? acrossBranches : adjacent)(current, direction)
}

// pointer capture stays with the original headphones. gaps between
// labels keep the last signal so crossing a long path doesn't chatter.
export function followPath(press, hear, cancel, shift = press?.shiftKey) {
  const controller = new AbortController()
  const options = { capture: true, signal: controller.signal }
  let current, focus, source, sender
  let moved = false

  function clearSource() {
    source?.label.removeAttribute('data-heard')
    source = undefined
  }

  // keep a picked strike across its receivers. passing over an unrelated
  // part should neither affect that part nor lose the picked strike.
  function target(point) {
    const { hand, value } = point.detail || {}
    if (!shift) clearSource()
    if (shift && hand) {
      if (source?.label !== point.label || source.hit.index !== value) {
        clearSource()
        const owner = part(hand)
        source = { label: point.label, owner, hit: { id: hand, index: value } }
      }
      return { ...point, id: source.owner.id, band: '', strike: source.hit }
    }
    if (source) {
      source.paths ??= receivePaths(editor.session.p.parts, source.owner)
      const path = source.paths.get(part(point.id)?.id || point.id)
      if (path) return { ...point, strike: source.hit, path }
    }
    if (shift && point.before) {
      moved = true
      return { ...point, ...point.before }
    }
    return point
  }

  function visit(point) {
    if (!point) return false
    focus = point
    point = target(point)
    if (
      current?.label === point.label &&
      current.id === point.id &&
      current.band === point.band &&
      current.strike === point.strike &&
      current.detail?.value === point.detail?.value
    )
      return true
    if (current) {
      current.label.removeAttribute('data-heard')
      moved = true
    }
    const node = get(point.id)
    const feed = get(point.label.dataset.feed)
    const send = throughSend(editor.session, feed || sender?.send, node)
    if (!send) sender = undefined
    else if (send === node) sender = { send, from: point.label }
    else if (sender?.send !== send) sender = undefined
    current = { ...point, audition: send }
    current.label.dataset.heard = point.band
    if (current.strike) source.label.dataset.heard = 'strike'
    else source?.label.removeAttribute('data-heard')
    hear(current)
    return true
  }
  function move(e) {
    if (press && press.pointerId !== e.pointerId) return
    // A dragged processor will take over M. Don't strike the passing node first.
    if (!press && e.buttons & 1 && current?.label.closest('[data-insert]')) return
    visit(pointAt(press ? document.elementFromPoint(e.clientX, e.clientY) : e.target, e))
  }

  function side(e) {
    if (e.key !== 'Shift') return
    shift = e.type === 'keydown'
    if (source || focus?.before || focus?.detail?.hand) visit(focus)
  }

  function step(e) {
    if (e.altKey || e.metaKey || e.ctrlKey) return
    const detail = focus?.detail
    if (e.key === 'Enter') {
      const target = focus?.label
      const opens = target?.matches(
        'button:is(.path-name,[data-jump],[data-join],[data-lane],.send-link,.feed-from,.send-origin)'
      )
      if (!opens && !detail?.accept) return
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat) return
      cancel()
      if (detail?.accept) detail.accept(detail.value)
      else target.click()
      return
    }
    const across = e.key === 'ArrowUp' || e.key === 'ArrowDown'
    const direction = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[e.key]
    if (!direction) return
    if (!across && detail?.step) {
      e.preventDefault()
      e.stopPropagation()
      const value = detail.step(detail.value, direction, shift)
      visit({ ...focus, detail: { ...detail, value } })
      return
    }
    if (
      e.shiftKey &&
      !source &&
      !focus?.label.closest('.return-strip, .parallel, .groups, .repeat-output')
    )
      return
    // a graph can expose several signals at one pointer location. step
    // through the ones it shows, in display order, before leaving the graph.
    const order = detail?.order?.() ?? detail?.outlets?.keys()
    if (!across && order) {
      e.preventDefault()
      e.stopPropagation()
      const items = Array.from(order)
      const i = items.indexOf(detail.value)
      const value = items[i + direction]
      if (i < 0 || value === undefined) return
      const band = detail.outlets?.[value] ?? focus.band
      visit({ ...focus, band, detail: { ...detail, value } })
      detail.reveal?.(value)
      return
    }

    if (!current) return
    const path = nextStep(current, sender, direction, across)
    if (!path) return
    e.preventDefault()
    e.stopPropagation()
    const { next, strip } = path
    if (!next) return
    visit(next)
    const { label } = next
    const sidebar = label.closest('.path-scroll')
    if (sidebar) {
      into(label, sidebar)
      label.focus({ preventScroll: true })
      return
    }
    const paths = label.closest('[data-paths]')
    if (paths) {
      const row = label.closest('.return-strip')
      into(row && row.offsetHeight <= paths.clientHeight ? row : label, paths)
    }
    if (strip?.matches('.repeat-output'))
      label.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    else if (across || paths) into(label, editorRegion(label))
    else into(label, strip, 36)
    label.focus({ preventScroll: true })
  }

  if (press) visit(pointAt(press.currentTarget))
  else {
    const hover = $$('#instrument :hover').at(-1)
    if (!visit(pointAt(hover))) visit(pointAt(document.activeElement))
    window.addEventListener('focusin', (e) => visit(pointAt(e.target)), options)
    window.addEventListener('keydown', step, options)
    window.addEventListener('blur', cancel, { signal: controller.signal })
    window.addEventListener(
      'keyup',
      (e) => {
        if (e.key.toLowerCase() === 'm') cancel()
      },
      options
    )
  }
  window.addEventListener('keydown', side, options)
  window.addEventListener('keyup', side, options)
  window.addEventListener('pointermove', move, options)

  return () => {
    controller.abort()
    clearSource()
    current?.label.removeAttribute('data-heard')
    return moved
  }
}
