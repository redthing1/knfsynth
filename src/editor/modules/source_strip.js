import { grainRead, isAudioDriver, isImpactSource } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { gap, row, span } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { hasLevel } from '../model/assignment.js'
import { separated } from '../model/outlets.js'
import {
  hitTargets,
  editor,
  part,
  selectedPort,
  outputName,
  hasBand,
  val
} from '../workspace/context.js'
import { choice, segments } from '../workspace/controls.js'
import { linkMode } from '../workspace/driver.js'
import { addTarget } from '../workspace/wire_picker.js'
import { sourceOutputs, bandOutputs } from '../workspace/groups.js'
import { sourceEffect, bandEffect } from '../workspace/insert_actions.js'
import { tap } from '../workspace/listening.js'
import { live } from '../workspace/live.js'
import { portName, selectPort } from '../workspace/ports.js'
import { launchControl } from './hit_input.js'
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

function portSwitch(m) {
  const items = ['rest', 'band'].map((port) => ({
    name: 'Follow ' + outputName(m, port),
    text: outputName(m, port, true)
  }))
  const index = () => Number(selectedPort(m) === 'band')
  const pick = segments(
    'Output of ' + m.name,
    items,
    items[index()].name,
    (_, i) => selectPort(m, !!i),
    {
      inspect(button, i) {
        button.dataset.listen = m.id
        button.dataset.band = i ? 'band' : 'rest'
      }
    }
  )
  pick.classList.add('port-select')
  return live(pick, (el) => el.parameter.set(index(), true))
}

export function sourceStrip(m, pages) {
  const b = part(m.id)
  const { output, options } = sourceOutputs(m, b)
  const tools = row('source-tools')
  if (pages) tools.append(pages.tab)
  else if (isAudioDriver(m)) tools.append(addTarget(m))
  const scan = m.kind === 'field' || (m.kind === 'bank' && val(m, 'partials').points.length > 1)
  const readers = []
  if (scan || ['take', 'contact', 'receive'].includes(m.kind))
    readers.push(choice(m, 'clock', { arrows: false }))
  if (m.kind === 'take' && val(m, 'clock') === grainRead) readers.push(launchControl(m))
  if (scan && scanDials(m).includes('time')) readers.push(beatMenu(m))
  tools.append(...readers)
  const driven = filterTargets(m)
  const split = separated(m) && hasBand(m)
  const paths = row('source-paths', driven, gap(), split && portSwitch(m), span('connector', '→'))

  const target = outputMenu('Output of ' + portName(m), options, output)
  const direct = driven || outputsOf(b, m).length || (isImpactSource(m) && hitTargets(m).length)
  if (direct) {
    const name = target.title
    live(target, (button) => {
      const silent = !hasLevel(editor.session, m)
      button.classList.toggle('unwired', silent)
      const hint = silent ? name + ' · Direct level is zero' : name
      if (button.title !== hint) button.title = hint
    })
  }

  const ins = sourceEffect(m, { name: portName(m) })
  tools.append(paths)
  if (split || (m.kind === 'table' && val(m, 'cycles').group)) {
    const port = bandOutputs(m, b)
    const band = outputMenu(portName(m, true) + ' output', port.options, port.output)
    const mainPath = span('main-outlet', target, ins)
    const bandPath = span('group-outlet', band, bandEffect(m, portName(m, true)))
    paths.append(mainPath, bandPath)
    live(paths, () => {
      const group = split
        ? selectedPort(m) === 'band'
        : (editor.view.together || editor.view).pages.get(m.id) === 'groupScan'
      mainPath.hidden = group
      bandPath.hidden = !group
    })
  } else paths.append(target, ins)
  return { tools, readers, mix: mixDials(m, direct) }
}
