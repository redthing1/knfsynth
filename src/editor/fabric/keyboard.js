import { div } from './elements.js'
import { midi } from './parameter.js'

// Black keys sit on the boundary between the adjoining white keys.
export function keyboard(first, count, make) {
  const board = div('keyboard')
  let white = 0
  for (let i = 0; i < count; i++) {
    const key = first + i
    const name = midi(key)
    const black = name.includes('#')
    const button = make(key, name, black, i)
    button.classList.add(black ? 'black' : 'white')
    button.style.setProperty('--index', white)
    if (!black) white++
    board.append(button)
  }
  board.style.setProperty('--available', white)
  return board
}
