import { stackVoices } from '../../../knf/patch/catalog.js'
import { cmd, icon, row, short } from '../../fabric/elements.js'
import { fmt } from '../../fabric/parameter.js'
import { openCommands } from '../../fabric/menu.js'
import { inStack, stackOrder } from '../../model/stack.js'
import { param, stackSelection, val } from '../../workspace/context.js'
import { followSelection, tap } from '../../workspace/listening.js'
import { listenAcross } from '../../workspace/listen_path.js'
import { live, refresh } from '../../workspace/live.js'

export function choose(m, slot) {
  const state = stackSelection(m)
  if (!state || state.i === slot) return
  state.i = slot
  followSelection(m, 'member')
  refresh()
}

// Spread shows cents around each voice's own note. Keep an edited interval
// visible even when all the detune handles meet at zero.
export function memberSettings(m, voice) {
  const tune = voice.tune && val(m, voice.tune)
  const level = val(m, voice.level)
  const parts = []
  if (tune) parts.push((tune > 0 ? '+' : '') + fmt(tune, 2) + ' st')
  if (level !== 100) parts.push(fmt(level, 0) + '%')
  return parts.join(' · ')
}

export function memberPicker(m) {
  const count = param(m, 'unison')
  const current = () => stackSelection(m).i
  const order = () => stackOrder(count.value).map((v) => v.slot)
  const select = (slot) => choose(m, slot)
  const phones = tap(m, 'member')
  const back = icon('Previous voice', 'prev', () => step(-1))
  const next = icon('Next voice', 'next', () => step(1))
  const name = short('Select voice', '', menu, 'flat')
  const picker = row('stack-picker', phones, back, name, next)
  const listen = listenAcross(name, m, 'member', { at: current, current, select, order })
  const restore = short('Enable this voice', '', () => count.set(required()))
  picker.append(restore)

  function required() {
    if (count.value === 1 && !current()) return 3
    let n = count.value
    while (n < count.max && !inStack(n, current())) ++n
    return n
  }

  function step(delta) {
    const slots = order()
    const i = slots.indexOf(current())
    if (i >= 0) select(slots[(i + delta + slots.length) % slots.length])
  }

  function menu() {
    const actions = stackOrder(count.value).map((v) => {
      const label = [v.name, memberSettings(m, v)].filter(Boolean).join(' · ')
      return cmd(label, () => select(v.slot))
    })
    openCommands(name, 'Voice', actions)
  }

  picker.addEventListener('keydown', (e) => {
    if (e.altKey || e.metaKey || e.ctrlKey) return
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[e.key]
    if (!delta) return
    e.preventDefault()
    e.stopPropagation()
    step(delta)
  })
  phones.title += ' · ← → voices'
  phones.addEventListener('click', () => phones.focus({ preventScroll: true }))

  let last, size
  return live(picker, () => {
    if (size === count.value && last === current()) return
    size = count.value
    last = current()
    const voice = stackVoices[last]
    const active = inStack(size, last)
    const solo = size === 1 && !last
    name.hidden = solo
    listen(active)
    phones.hidden = back.hidden = next.hidden = !active
    restore.hidden = active
    name.disabled = !active
    name.textContent = voice.name
    name.setAttribute('aria-label', 'Select voice · ' + voice.name)
    name.title = voice.name + ' · ← → voices · M to listen'
    if (!active) {
      restore.title = solo ? 'Add a pair to ' + m.name : 'Enable ' + voice.name
      restore.textContent = solo ? '+ Pair' : '+ ×' + required()
      restore.setAttribute('aria-label', restore.title)
    }
  })
}

// Hold the preview on the original handle while the pointer crosses other voices.
export function preview(plot, at, show) {
  let last
  function paint(target) {
    if (target === last) return
    last = target
    show(target)
  }
  function point(e) {
    if (plot.hasAttribute('data-active')) return
    const box = plot.getBoundingClientRect()
    paint(at((e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height))
  }
  plot.addEventListener('pointermove', point)
  plot.addEventListener('pointerdown', point)
  plot.addEventListener('pointerleave', () => {
    if (!plot.hasAttribute('data-active')) paint()
  })
  plot.addEventListener('lostpointercapture', () => paint())
}
