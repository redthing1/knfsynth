import { audioLinks } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { cmd, short } from '../fabric/elements.js'
import { wireBetween } from '../model/oscillators.js'
import { signalControl } from '../workspace/controls.js'
import { editor, part, val } from '../workspace/context.js'
import { live } from '../workspace/live.js'
import { open, openGroup } from '../workspace/navigation.js'

export function pair(wire) {
  const { together, focus } = editor.view
  const { from, to } = wire
  if (together?.ids.length === 2 && together.ids.includes(from) && together.ids.includes(to))
    return open(focus === from ? to : from)
  openGroup('Oscillators', [wire.id + '.depth', to + '.pitch'])
}

export function edge(from, to) {
  const wire = wireBetween(part(from.id), from, to)
  const name = 'Edit ' + from.name + ' and ' + to.name + ' together'
  const btn = short(name, '', () => pair(wire), 'flat audio-link')
  signalControl(btn, wire, 'depth')
  return live(btn, (n) => {
    const mode = audioLinks[val(wire, 'link')]
    const label = mode.short + ' →'
    n.classList.toggle('bypassed', !val(wire, 'on'))
    if (n.textContent === label) return
    n.textContent = label
    n.title = name + ' · ' + mode.name
  })
}

export function junction(to, inputs) {
  const label = inputs.length + ' inputs'
  const wires = inputs.map((m) => wireBetween(part(m.id), m, to))
  const choices = () => [
    cmd('Edit together', () =>
      openGroup(to.name + ' inputs', [...wires.map((w) => w.id + '.depth'), to.id + '.pitch'])
    ),
    ...inputs.map((m, i) =>
      cmd(m.name + ' · ' + audioLinks[val(wires[i], 'link')].short + ' → ' + to.name, () =>
        open(m.id)
      )
    )
  ]
  return menu(label + ' to ' + to.name, choices, label, 'key feed')
}
