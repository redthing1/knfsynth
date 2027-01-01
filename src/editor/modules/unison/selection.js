import { stackVoices } from '../../../knf/patch/catalog.js'
import { cmd, icon, row, short } from '../../fabric/elements.js'
import { openCommands } from '../../fabric/menu.js'
import { inStack, stackOrder } from '../../model/stack.js'
import { param, stackSelection } from '../../workspace/context.js'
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
  const listen = listenAcross(name, m, 'member', { current, select, order })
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
    const actions = stackOrder(count.value).map((v) => cmd(v.name, () => select(v.slot)))
    openCommands(name, 'Voice', actions)
  }

  picker.addEventListener('keydown', (e) => {
    if (e.altKey || e.metaKey || e.ctrlKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return
    e.preventDefault()
    e.stopPropagation()
    step(e.key === 'ArrowRight' ? 1 : -1)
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
