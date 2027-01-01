import { $, div, icon } from '../../fabric/elements.js'
import { chain } from '../../model/chain.js'
import { fullEditor } from '../../modules/panel.js'
import { editor, get, part } from '../context.js'
import { devices } from '../path/links.js'
import { reveal, selected } from '../focus.js'
import { refresh } from '../live.js'
import { open } from '../navigation.js'

export function deskSpace(parent) {
  const cols = Math.max(1, Math.floor(parent.clientWidth / 384))
  const rows = Math.max(2, Math.floor(parent.clientHeight / 212))
  return { cols, rows }
}

export function sizeBoard(board, cols, count) {
  board.style.setProperty('--desk-columns', Math.max(1, cols))
  board.style.maxHeight = Math.ceil(count / cols) * 390 + 'px'
}

export function backOnDesk() {
  const { layout, view } = editor
  if (layout !== 'Desk' || view.drawingId || view.together) return false
  const step = view.desk.back()
  if (!step) return false
  open(step.from)
  const surface = $('#editors')
  surface.scrollTop = step.scroll
  const field = step.field && $('[data-control="' + step.field + '"]', surface)
  if (field) {
    const control = field.matches('button') ? field : $('.kf-edit,button', field)
    control?.focus({ preventScroll: true })
  }
  return true
}

function backButton(board, step) {
  const old = $('.desk-back', board)
  if (step && old?.dataset.from === step.from && old.dataset.to === step.to) return
  old?.remove()
  if (!step) return
  const title = $('[data-module="' + step.to + '"] .module-title', board)
  const name = 'Back to ' + get(step.from).name + ' · Esc'
  const button = icon(name, 'prev', backOnDesk, 'icon desk-back')
  button.dataset.from = step.from
  button.dataset.to = step.to
  title.prepend(button)
}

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
    if (!e.altKey) return
    const board = card.parentNode
    const columns = Number(board.style.getPropertyValue('--desk-columns'))
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[e.key]
    if (!delta) return
    e.preventDefault()
    const { slots } = editor.view.desk.current
    const to = slots[slots.indexOf(m.id) + delta]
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
  backButton(board, desk.previous)
}

// Only a change of subject or more room adds editors. A drag in progress
// must finish against the same control, even during a host resize.
export function createBoard() {
  const { view, session } = editor
  const { desk } = view
  const board = div('board desk')
  const owner = part(session.panelId(view.focus))
  board.dataset.owner = owner?.id || 'bus'
  const all = devices(owner)
  const available = new Set(all.map((m) => m.id))
  const order = all.filter((m) => !chain.isMixer(m)).map((m) => m.id)

  const afterDrag = () => {
    if (!board.isConnected) return
    board.fit()
    selected()
    refresh()
  }

  board.destination = (id) => {
    const { slots } = desk.current
    if (slots.includes(id)) return id
    if (!available.has(id) || slots.length < board.capacity) return
    return slots[desk.replacement()]
  }

  board.fit = () => {
    const active = $('[data-active]', board)
    if (active) {
      active.addEventListener('lostpointercapture', afterDrag, { once: true })
      return
    }
    const parent = board.parentNode
    const { cols, rows } = deskSpace(parent)
    const focus = session.panelId(view.focus)
    board.capacity = Math.max(4, cols * rows)
    desk.arrange(available, order, focus, board.capacity)
    mount(board, desk)

    const count = desk.current.slots.length
    const width = Math.min(cols, count === 4 ? 2 : count)
    sizeBoard(board, width, count)
    board.classList.toggle('three-editors', count === 3 && width === 2)
  }
  return board
}
