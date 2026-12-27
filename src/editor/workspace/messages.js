import { el, $, icon } from '../fabric/elements.js'

function dialog(label, ...content) {
  const d = el('dialog', 'kf-popup float', ...content)
  d.setAttribute('aria-label', label)
  d.addEventListener('close', () => d.remove(), { once: true })
  d.addEventListener('pointerdown', (e) => {
    if (e.target === d) d.close()
  })
  $('#instrument').append(d)
  d.showModal()
  return d
}

function ask(label, value, fn) {
  const input = el('input', '')
  input.value = value
  input.spellcheck = false
  input.maxLength = 22
  input.setAttribute('aria-label', label)
  const form = el('form', '', el('label', '', label, input), icon('Apply', 'check'))
  form.lastChild.type = 'submit'
  const d = dialog(label, form)
  input.select()
  form.onsubmit = (e) => {
    e.preventDefault()
    const text = input.value.trim()
    d.close()
    if (text && text !== value) fn(text)
  }
}
let timeout
function say(text) {
  const n = $('#notice')
  n.hidden = false
  n.textContent = text
  clearTimeout(timeout)
  timeout = setTimeout(() => (n.hidden = true), 2300)
}
// A plotted edit snapshots once and uses the same Parameter as its dial.

export { dialog, ask, say }
