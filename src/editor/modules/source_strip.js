import { grainRead, isAudioDriver, isImpactSource } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { gap, row, span } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { hasLevel } from '../model/assignment.js'
import { separated, restName } from '../model/outlets.js'
import { grainTargets, editor, part, tableGroupName, val } from '../workspace/context.js'
import { choice } from '../workspace/controls.js'
import { linkMode } from '../workspace/driver.js'
import { addTarget } from '../workspace/wire_picker.js'
import { sourceOutputs, bandOutputs } from '../workspace/groups.js'
import { insertButton, bandEffect } from '../workspace/insert_actions.js'
import { tap } from '../workspace/listening.js'
import { live } from '../workspace/live.js'
import { portName } from '../workspace/ports.js'
import { launchControl } from './grain_input.js'
import { beatMenu } from './beats.js'
import { scanDials } from './field.js'
import { filterTargets } from './filter/input.js'
import { quickWire, outputsOf } from '../model/oscillators.js'

function mixDials(m, direct) {
  const mix = ['pan', direct ? ['level', 'Direct'] : 'level']
  const wire = quickWire(part(m.id), m)
  if (wire) {
    const label = live(span(''), (n) => {
      const mode = linkMode(wire).short
      if (n.textContent !== mode) n.textContent = mode
    })
    mix.unshift(['depth', label, wire])
  }
  return mix
}

function outputMenu(name, options, label) {
  const target = menu(name, options, span('destination', label), 'key source-out')
  target.append(symbol('down'))
  target.title = name + ' · ' + label
  return target
}

export function peakOutput(m) {
  const { title, output, options } = bandOutputs(m)
  const route = outputMenu(portName(m, true) + ' output', options, separated(m) ? output : title)
  route.title = title + ' → ' + output
  return row('peak-output', tap(m, 'band'), route, bandEffect(m, title))
}

export function sourceStrip(m, pages) {
  const b = part(m.id)
  const { current, output, options } = sourceOutputs(m, b)
  const tools = row('source-tools')
  if (pages) tools.append(pages.tab)
  else if (isAudioDriver(m)) tools.append(addTarget(m))
  const scan = m.kind === 'field' || (m.kind === 'bank' && val(m, 'partials').points.length > 1)
  const readers = []
  if (scan || ['take', 'contact', 'receive'].includes(m.kind)) readers.push(choice(m, 'clock', { arrows: false }))
  if (m.kind === 'take' && val(m, 'clock') === grainRead) readers.push(launchControl(m))
  if (scan && scanDials(m).includes('time')) readers.push(beatMenu(m))
  tools.append(...readers)
  const driven = filterTargets(m)
  const paths = row('source-paths', driven, gap(), span('connector', '→'))

  const target = outputMenu('Output of ' + portName(m), options, output)
  if (separated(m)) {
    const prefix = span('outlet-name', restName(m) + ' → ')
    target.querySelector('.destination').prepend(prefix)
  }
  const direct = driven || outputsOf(b, m).length || (isImpactSource(m) && grainTargets(m).length)
  if (direct) {
    const name = target.title
    live(target, (button) => {
      const silent = !hasLevel(editor.session, m)
      button.classList.toggle('unwired', silent)
      const hint = silent ? name + ' · Direct level is zero' : name
      if (button.title !== hint) button.title = hint
    })
  }

  const scope = current || m
  const ins = insertButton(scope, {
    name: 'Process ' + portName(scope) + ' before amp'
  })
  tools.append(paths)
  if (m.kind === 'table' && val(m, 'cycles').group) {
    const port = bandOutputs(m, b)
    const band = outputMenu(portName(m, true) + ' output', port.options, port.output)
    paths.append(
      span('main-outlet', target, ins),
      span('group-outlet', band, bandEffect(m, tableGroupName(m, true)))
    )
  } else paths.append(target, ins)
  return { tools, readers, mix: mixDials(m, direct) }
}
