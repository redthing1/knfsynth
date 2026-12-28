import { $, $$ } from '../fabric/elements.js'

const reveal = (n) => n.scrollIntoView({ block: 'nearest', inline: 'nearest' })

function adjacent(button, key) {
  const lane = button.closest('.beat-lane')
  const step = button.dataset.step
  const at = (row) => row && $(step == null ? '.lane-name' : '[data-step="' + step + '"]', row)
  switch (key) {
    case 'Home':
      return $('.cell', lane)
    case 'End':
      return $('.cell:last-child', lane)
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
  const { event, step, pitch } = picked.dataset
  if (previous?.event === event && (previous.step !== step || previous.pitch !== pitch))
    reveal(picked)
}
