import { audioLinks, canDrive } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { cmd, short } from '../fabric/elements.js'
import { canFeed, inputsOf } from '../model/oscillators.js'
import { routingButton } from '../workspace/source_picker.js'
import { signalControl } from '../workspace/controls.js'
import { compactName, editor, get, part, val } from '../workspace/context.js'
import { live } from '../workspace/live.js'
import { open, openGroup } from '../workspace/navigation.js'

function pair(from, to) {
  const { together, focus } = editor.view
  if (together?.ids.length === 2 && together.ids.includes(from.id) && together.ids.includes(to.id))
    return open(focus === from.id ? to.id : from.id)
  openGroup('Oscillators', [from.id + '.depth', to.id + '.pitch'])
}

function edge(from, to, receiver = false) {
  const name = 'Edit ' + from.name + ' and ' + to.name + ' together'
  const btn = short(name, '', () => pair(from, to), receiver ? 'key feed' : 'flat audio-link')
  signalControl(btn, from, 'depth')
  return live(btn, (n) => {
    const mode = audioLinks[val(from, 'link')]
    const label = receiver ? '← ' + mode.short + ' ' + compactName(from) : mode.short + ' →'
    if (n.textContent === label) return
    n.textContent = label
    n.title = name + ' · ' + mode.name
  })
}

function junction(to, inputs) {
  const label = inputs.length + ' inputs'
  const choices = () => [
    cmd('Edit together', () =>
      openGroup(to.name + ' inputs', [...inputs.map((m) => m.id + '.depth'), to.id + '.pitch'])
    ),
    ...inputs.map((m) =>
      cmd(m.name + ' · ' + audioLinks[val(m, 'link')].short + ' → ' + to.name, () => open(m.id))
    )
  ]
  return menu(label + ' to ' + to.name, choices, label, 'key feed')
}

function routing(m) {
  if (!canDrive(m)) return null
  const b = part(m.id)
  const inputs = inputsOf(b, m)
  const targets = b.sources.filter((to) => canFeed(b, m, to))
  if (!inputs.length && !targets.length) return null
  if (!targets.length) return inputs.length === 1 ? edge(inputs[0], m, true) : junction(m, inputs)
  const related = () => {
    const items = inputs.map((src) => cmd('Edit with ' + src.name, () => pair(src, m)))
    const out = get(m.to)
    if (out) items.push(cmd('Edit with ' + out.name, () => pair(m, out)))
    return items
  }
  const btn = routingButton(m, targets, related)
  if (m.to) signalControl(btn, m, 'depth')
  else if (inputs.length === 1) signalControl(btn, inputs[0], 'depth')
  return live(btn, (n) => {
    const parts = []
    if (inputs.length === 1 && !m.to) {
      const src = inputs[0]
      parts.push('← ' + audioLinks[val(src, 'link')].short + ' ' + compactName(src))
    } else if (inputs.length) parts.push('← ' + inputs.length)
    if (m.to) parts.push(audioLinks[val(m, 'link')].short + ' → ' + compactName(get(m.to)))
    const label = parts.join(' · ') || 'Modulate'
    if (n.textContent !== label || n.title === 'Oscillator routing') {
      n.textContent = label
      n.title = 'Audio routing · ' + label
    }
  })
}

export { edge, junction, routing }
