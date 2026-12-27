import { symbol } from './symbols.js'

function el(tag, cls, ...items) {
  const node = document.createElement(tag)
  node.className = cls
  for (const item of items.flat()) if (item != null && item !== false) node.append(item)
  return node
}

const span = (cls, ...content) => el('span', cls, ...content)
const div = (cls, ...items) => el('div', cls, ...items)
const row = (cls, ...items) => div('kf-row ' + cls, ...items)
const head = (cls, ...items) => div('kf-head ' + cls, ...items)
const panel = (cls, ...items) => el('section', 'kf-panel ' + cls, ...items)
const gap = () => span('kf-slot')
const label = (text) => span('kf-caption', text)
const glyph = (name) => name && symbol(name)
function marker(color) {
  const dot = span('kf-gem')
  if (color) dot.style.setProperty('--kf-source', color)
  dot.setAttribute('aria-hidden', 'true')
  return dot
}

function button(name, { text, icon, style = 'key', action, disabled = false } = {}) {
  const b = el('button', 'kf-btn ' + style, glyph(icon), text ?? (icon ? '' : name))
  b.type = 'button'
  b.setAttribute('aria-label', name)
  if (icon || (text != null && text !== name)) b.title = name
  b.disabled = disabled
  if (action) b.addEventListener('click', action)
  return b
}

const $ = (sel, el = document) => el.querySelector(sel)
const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel))

const mark = (n, text) => {
  n.title = text
  n.setAttribute('aria-label', text)
  return n
}

const id = (n, name) => {
  n.id = name
  return n
}

const pressed = (n, state) => {
  n.setAttribute('aria-pressed', !!state)
  return n
}

const textButton = (name, action, style = 'key', text = name) =>
  button(name, { action, style, text })
const short = (name, text, action, style = 'key') =>
  mark(textButton(name, action, style, text), name)
const icon = (name, glyph, action, style = 'icon') => button(name, { icon: glyph, style, action })
const cmd = (name, action, icon) => ({ name, action, icon })

export {
  el,
  div,
  span,
  row,
  panel,
  head,
  gap,
  marker,
  button,
  label,
  glyph,
  $,
  $$,
  mark,
  id,
  pressed,
  short,
  icon,
  cmd,
  textButton
}
