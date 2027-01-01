import { $, div } from '../../fabric/elements.js'
import { fullEditor } from '../../modules/panel.js'
import { editor, get } from '../context.js'
import { devices } from '../path/links.js'
import { reveal, selected } from '../focus.js'
import { refresh } from '../live.js'
import { adjacentSlot, deskColumns, deskSpace, setColumns } from './grid.js'

function swap(board, from, to) {
  const { desk } = editor.view
  desk.swap(from, to)
  mount(board, desk)
  selected()
  reveal(from)
}

export function editorDrop(node, target) {
  const element = target?.closest('.desk > [data-module]')
  if (!element || element.dataset.module === node.id) return
  const to = element.dataset.module
  return {
    element,
    label: node.name + ' ↔ ' + get(to).name,
    commit: () => swap(element.parentNode, node.id, to)
  }
}

export function deskCard(m) {
  const card = fullEditor(m)
  const label = $('.node-title', card)
  if (!label) return card
  label.dataset.arrange = m.id
  label.title = [label.title, 'Drag to swap editors · Alt + arrows'].filter(Boolean).join(' · ')
  label.addEventListener('keydown', (e) => {
    if (!e.altKey || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return
    const board = card.parentNode
    const columns = Number(board.style.getPropertyValue('--desk-columns'))
    e.preventDefault()
    const { slots } = editor.view.desk.current
    const to = slots[adjacentSlot(slots.indexOf(m.id), slots.length, columns, e.key)]
    if (to) swap(board, m.id, to)
    label.focus({ preventScroll: true })
  })
  return card
}

function mount(board, desk) {
  const { slots } = desk.current
  const mounted = new Map([...board.children].map((card) => [card.dataset.module, card]))
  for (const [id, card] of mounted) {
    if (!slots.includes(id)) card.remove()
  }
  for (const [index, id] of slots.entries()) {
    const card = mounted.get(id) ?? deskCard(get(id))
    const here = board.children[index]
    if (here !== card) board.insertBefore(card, here ?? null)
  }
}

export function createBoard() {
  const { desk } = editor.view
  const board = div('board desk wrapped')
  board.dataset.owner = desk.owner
  const order = devices(get(desk.owner)).map((m) => m.id)

  board.sync = () => {
    desk.arrange(order)
    mount(board, desk)
  }
  board.sync()

  // Let a drag finish on the same control before reflowing the rows.
  const afterDrag = () => {
    if (!board.isConnected) return
    board.fit()
    selected()
    refresh()
  }

  board.fit = () => {
    const active = $('[data-active]', board)
    if (active) {
      active.addEventListener('lostpointercapture', afterDrag, { once: true })
      return
    }
    const space = deskSpace(board.parentNode)
    setColumns(board, deskColumns(space, desk.current.slots.length))
  }
  return board
}
