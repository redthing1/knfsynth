import { div, gap, short, span } from '../../fabric/elements.js'
import { symbol } from '../../fabric/symbols.js'
import { chain } from '../../model/chain.js'
import { groups } from '../../model/groups.js'
import { audioGraph } from '../../model/oscillators.js'
import { separated } from '../../model/outlets.js'
import { insertNodes } from '../../model/patch.js'
import { filterLink } from '../../modules/filter/input.js'
import { edge } from '../../modules/operators.js'
import { editor, get, partName } from '../context.js'
import { number } from '../controls.js'
import { insertButton } from '../insert_actions.js'
import { tap } from '../listening.js'
import { open, openPart } from '../navigation.js'
import { inputPorts } from '../ports.js'
import { line, moduleLink, sequence, steps } from './series.js'

function drivers(b) {
  const box = div('path-drivers')
  const driving = new Set()
  for (const { from, to } of audioGraph(b).edges) {
    box.append(line('path-wire', moduleLink(from, b), edge(from, to), moduleLink(to, b)))
    driving.add(from)
  }
  for (const fx of insertNodes(b)) {
    const source = get(fx.driver)
    if (!source) continue
    box.append(line('path-wire', moduleLink(source, b), filterLink(source, fx), moduleLink(fx, b)))
    driving.add(source)
  }
  for (const m of b.sources) {
    if (!m.modFx?.length) continue
    const path = sequence(b, m)
    box.append(line('path-loop', m.name, 'Mod FX', gap(), path.at(0)), steps(b, path))
    driving.add(m)
  }
  return { box, driving }
}

function sourceGap({ node, band, name }) {
  const button = insertButton(node, { band, text: '+', name: 'Process ' + name + ' only' })
  button.title = name + ' → FX → Sum'
  button.dataset.listen = node.id
  if (band) button.dataset.band = 'band'
  return button
}

function oscillator(b, port, driving, after) {
  const { node, band } = port
  const outlet = separated(node) ? (band ? 'band' : 'rest') : ''
  const level = driving.has(node) && number(node, 'level')
  return line('path-source', moduleLink(node, b, band), level, tap(node, outlet), after)
}

function partInput(b) {
  const name = partName(b)
  const link = short('Edit ' + name, name, () => openPart(b), 'node-button path-module')
  link.dataset.listen = b.id
  return line('path-source', link, tap(b))
}

function sum(mixer, ports, after) {
  const name = ports.length === 2 ? 'Both' : 'Sum'
  const contents = [symbol('merge'), name]
  const label = mixer
    ? short('Edit source levels', contents, () => open(mixer.id), 'flat path-join')
    : span('path-join', contents)
  if (mixer) label.dataset.jump = mixer.id
  return line('path-tail', label, gap(), after)
}

// A single processor on one source stays on the source row. Deliberate
// groups expose their membership, mix and named join in full.
export function signalPath(b) {
  const { p } = editor.session
  const owner = b || p
  const mixer = groups.mixer(owner)
  const ports = inputPorts(owner)
  const root = sequence(b)
  const path = div('path-body')
  const { box, driving } = b ? drivers(b) : {}
  if (box?.childElementCount) path.append(box)

  function inputs(lane) {
    const matches = ports.filter((port) => (port.output || '') === (lane?.id || ''))
    return matches.map((port) => {
      if (!b) return partInput(port.node)
      return oscillator(b, port, driving, !lane && sourceGap(port))
    })
  }

  const single = mixer && b && chain.sourcePath(p, b)
  const start = single ? 1 : 0
  if (!mixer || single) {
    const inlet = div('path-inputs')
    for (const port of ports) {
      if (!b) inlet.append(partInput(port.node))
      else if (single && port.node === single.source) {
        const lane = sequence(single.lane)
        inlet.append(div('path-branch', oscillator(b, port, driving, lane.at(0)), steps(b, lane)))
      } else {
        const after = ports.length === 1 ? root.at(0) : sourceGap(port)
        inlet.append(oscillator(b, port, driving, after))
      }
    }
    if (!b || ports.length > 1 || single) inlet.append(sum(mixer, ports, root.at(start, '+ FX')))
    path.append(inlet)
  }
  path.append(steps(b, root, { start, inputs, root: true }))
  return path
}
