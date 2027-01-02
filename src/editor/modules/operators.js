import { menu } from '../fabric/controls.js'
import { cmd, short } from '../fabric/elements.js'
import { incoming } from '../model/patch.js'
import { wireBetween } from '../model/oscillators.js'
import { signalControl } from '../workspace/controls.js'
import { compactName, editor, part, val } from '../workspace/context.js'
import { linkMode } from '../workspace/driver.js'
import { live } from '../workspace/live.js'
import { editInput, follow, open, openGroup } from '../workspace/navigation.js'

export function pair(wire) {
  editInput(wire.id)
}

export function edge(from, to) {
  const wire = wireBetween(part(from.id), from, to)
  const name = 'Edit ' + from.name + ' and ' + to.name + ' together'
  const btn = short(name, '', () => pair(wire), 'flat audio-link')
  signalControl(btn, wire, 'depth')
  return live(btn, (n) => {
    const mode = linkMode(wire)
    const label = mode.short + ' →'
    n.classList.toggle('bypassed', !val(wire, 'on'))
    if (n.textContent === label) return
    n.textContent = label
    n.title = name + ' · ' + mode.name
  })
}

export function connectionRoutes(plug, key = 'depth') {
  const count = incoming(editor.session.p, plug.id, key).length
  const text = count ? count + (count === 1 ? ' route' : ' routes') : '+ Mod'
  return short(
    'Modulate ' + compactName(plug),
    text,
    () => follow({ to: plug.id, key }),
    'key wire-routes'
  )
}

export function junction(to, inputs) {
  const label = inputs.length + ' inputs'
  const wires = inputs.map((m) => wireBetween(part(m.id), m, to))
  const choices = () => [
    cmd('Edit together', () =>
      openGroup(to.name + ' inputs', [...wires.map((w) => w.id + '.depth'), to.id + '.pitch'])
    ),
    ...inputs.map((m, i) =>
      cmd(m.name + ' · ' + linkMode(wires[i]).short + ' → ' + to.name, () => open(m.id))
    )
  ]
  return menu(label + ' to ' + to.name, choices, label, 'key feed')
}
