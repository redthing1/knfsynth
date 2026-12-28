import { limits } from '../../knf/patch/catalog.js'
import { cmd, short } from '../fabric/elements.js'
import { onContext, openCommands } from '../fabric/menu.js'
import { symbol } from '../fabric/symbols.js'
import { repeat } from '../model/repeat.js'
import { editor } from '../workspace/context.js'
import { drag } from '../workspace/controls.js'

function rotate(m, track, amount) {
  const lane = repeat.lane(m, track)
  editor.session.reshape(m, (grid) => repeat.rotate(grid, lane, amount))
}

function startHere(m, track, i) {
  if (!i) return []
  const item = cmd('Start ' + track + ' here', () => rotate(m, track, -i))
  if (track === 'notes' && !m.accentLength) item.hint = '+ accents'
  return [{ ...item, separate: true }]
}

function laneCommands(m, track) {
  const s = editor.session
  const items = [
    { ...cmd('Rotate left', () => rotate(m, track, -1)), hint: '←' },
    { ...cmd('Rotate right', () => rotate(m, track, 1)), hint: '→' }
  ]
  const size = 2 * repeat.lane(m, track).count
  if (size <= limits.repeatSteps)
    items.push(
      cmd('Duplicate to ' + size + ' steps', () =>
        s.edit('Duplicate ' + track, () => repeat.doubleLane(m, track))
      )
    )

  if (track === 'accents') {
    const name = m.accentLength ? 'Follow notes' : 'Separate accents'
    items.push(cmd(name, () => s.update(m, 'accentLength', m.accentLength ? 0 : m.length)))
  }
  return items
}

function laneLabel(m, track) {
  const title = track === 'notes' ? 'Notes' : 'Accents'
  const name = title + ' options'
  const open = (_, point) => openCommands(button, name, laneCommands(m, track), point)
  let moved = false
  const button = short(
    name,
    title,
    (e) => {
      if (!e.detail || !moved) open()
    },
    'flat repeat-lane'
  )
  button.append(symbol('down'))
  button.setAttribute('aria-haspopup', 'menu')
  button.title = 'Drag to rotate · Click for options'
  button.onkeydown = (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    rotate(m, track, e.key === 'ArrowLeft' ? -1 : 1)
  }
  onContext(button, open)
  return drag(
    button,
    'Rotate ' + track,
    () => {
      moved = false
      return { position: 0 }
    },
    ({ dx, w }, stroke) => {
      const steps = Math.round((dx * w) / 16)
      if (steps === stroke.position) return
      rotate(m, track, steps - stroke.position)
      stroke.position = steps
      moved = true
    }
  )
}

export { laneLabel, startHere }
