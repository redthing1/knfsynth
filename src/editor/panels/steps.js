import { $, $$, div, el, gap, mark, row, span } from '../fabric/elements.js'
import { svg } from '../fabric/plot.js'
import { editor } from '../workspace/context.js'
import { motion } from '../workspace/live.js'

const reveal = (n) => n.scrollIntoView({ block: 'nearest', inline: 'nearest' })

export function ruler(marks) {
  const ticks = div('steps')
  for (const [i, mark] of marks.entries()) {
    if (!mark) continue
    const tick = span(mark, i + 1)
    tick.style.gridColumn = i + 1
    ticks.append(tick)
  }
  const bar = row('step-ruler', span('ruler-name', 'Step'), ticks)
  bar.setAttribute('aria-hidden', 'true')
  return bar
}

// The range moves the visible window, never the playhead. Its thumb
// covers the same fraction of the phrase as the grid beside the labels.
export function overview(timeline, steps) {
  const lanes = $$('.beat-lane .steps', timeline)
  if (!lanes.length) return gap()
  const notes = svg('svg', {
    viewBox: '0 0 ' + steps + ' ' + lanes.length,
    preserveAspectRatio: 'none',
    'aria-hidden': true
  })
  let d = ''
  for (const [i, lane] of lanes.entries()) {
    for (const cell of $$('[data-event]', lane))
      d += 'M' + (+cell.dataset.step + 0.1) + ' ' + (i + 0.5) + 'h0.8'
  }
  notes.append(svg('path', { d }))
  const range = mark(el('input', ''), 'Scroll pattern')
  range.type = 'range'
  range.step = 'any'
  range.oninput = () => (timeline.scrollLeft = range.valueAsNumber)
  const cursor = span('step-cursor')
  cursor.hidden = true
  const map = div('step-map', notes, cursor, range)
  let current = -1
  motion(map, ({ playing, step }) => {
    const next = playing ? step : -1
    if (current === next) return
    current = next
    cursor.hidden = next < 0
    if (next >= 0) cursor.style.left = ((next + 0.5) * 100) / steps + '%'
  })

  let width, overflow
  function position() {
    if (!width || map.hidden) return
    range.valueAsNumber = timeline.scrollLeft
    const left = range.valueAsNumber
    const first = Math.floor((left / width) * steps) + 1
    const last = Math.ceil(((left + width - overflow) / width) * steps)
    range.setAttribute('aria-valuetext', 'Steps ' + first + '–' + last)
  }
  const resize = new ResizeObserver(() => {
    if (!timeline.isConnected) return resize.disconnect()
    const initial = !width
    overflow = timeline.scrollWidth - timeline.clientWidth
    width = lanes[0].offsetWidth
    map.hidden = overflow <= 0 || !width
    // Keep the active step in reach on rotation. A routine redraw should
    // respect a deliberate scroll away from the selected note.
    if (width && editor.dockMode === 'single' && (!initial || !editor.view.patternScroll)) {
      const picked = $('.picked', timeline)
      if (picked) reveal(picked)
    }
    if (map.hidden) return
    range.max = overflow
    range.style.setProperty('--window', (1 - overflow / width) * 100 + '%')
    position()
  })
  resize.observe(timeline)
  resize.observe(lanes[0])
  timeline.addEventListener('scroll', position)
  return div('kf-slot', map)
}

function adjacent(button, key) {
  const lane = button.closest('.beat-lane')
  const step = button.dataset.step
  const at = (row) => row && $(step == null ? '.lane-name' : '[data-step="' + step + '"]', row)
  switch (key) {
    case 'Home':
      return $('.cell', lane)
    case 'End':
      return $('.cell:last-child', lane)
    case 'PageUp':
    case 'PageDown': {
      const cells = $$('.cell', lane)
      const bars = $$('.cell.bar', lane).map((c) => Number(c.dataset.step))
      bars.push(cells.length)
      const i = Number(step || 0)
      const bar = bars.findIndex((start) => start > i) - 1
      const next = bar + (key === 'PageUp' ? -1 : 1)
      if (next < 0) return cells[0]
      if (next + 1 === bars.length) return cells.at(-1)
      return cells[Math.min(bars[next] + i - bars[bar], bars[next + 1] - 1)]
    }
    case 'ArrowUp':
      return at(lane.previousElementSibling)
    case 'ArrowDown':
      return at(lane.nextElementSibling)
    case 'ArrowLeft':
      return step == null ? null : button.previousElementSibling || $('.lane-name', lane)
    case 'ArrowRight':
      return step == null ? $('.cell', lane) : button.nextElementSibling
  }
}

function refocus(table, focus) {
  if (!focus?.closest('.pattern-grid')) return
  const { step, slot, pitch, pad } = focus.dataset
  if (step == null)
    return $$('.lane-name', table).find((n) =>
      pad ? pad === n.dataset.pad : n.textContent === focus.textContent
    )
  const row = slot ? '[data-slot="' + slot + '"]' : '[data-pitch="' + pitch + '"]'
  return $(row + '[data-step="' + step + '"]', table)
}

// the grid is one tab stop. moving the cursor needn't change the strike being edited.
export function navigateSteps(table, focus, previous, remove) {
  const picked = $('.picked', table)
  const current = refocus(table, focus)
  let anchor = current || picked || $('.cell', table)
  for (const button of $$('button', table)) button.tabIndex = button === anchor ? 0 : -1
  table.onfocusin = ({ target }) => {
    anchor.tabIndex = -1
    target.tabIndex = 0
    anchor = target
  }
  table.onkeydown = (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault()
      if (!e.repeat && e.target.dataset.event) remove(e.target.dataset.event)
      return
    }
    const next = adjacent(e.target, e.key)
    if (next === undefined) return
    e.preventDefault()
    if (!next) return
    next.focus({ preventScroll: true })
    reveal(next)
  }

  if (focus?.closest('.pattern-grid')) anchor.focus({ preventScroll: true })
  if (!picked) return
  const { event, step, pitch, slot } = picked.dataset
  // Changing pads can move the active row behind the pinned performance lane.
  if (
    (slot && slot !== previous?.slot) ||
    (editor.dockMode === 'single' && previous && previous.event !== event) ||
    (previous?.event === event && (previous.step !== step || previous.pitch !== pitch))
  )
    reveal(picked)
}
