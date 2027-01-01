import { splitInputs } from '../../../knf/patch/catalog.js'
import { menu } from '../../fabric/controls.js'
import { cmd, div, row, span } from '../../fabric/elements.js'
import { symbol } from '../../fabric/symbols.js'
import { chain } from '../../model/chain.js'
import { editor, routeNames } from '../context.js'
import { segments } from '../controls.js'
import { neighbour } from './preview.js'

const divisions = splitInputs.flatMap(({ ports = [] }, type) =>
  ports.map((name, i) => ({ type, input: i + 1, name, dry: ports[1 - i] }))
)

function inputPicker(options, text) {
  const share = menu('Send to effect', options, text, 'key fx-source')
  share.append(symbol('down'))
  return [share, span('connector', '›')]
}

function extraBranch({ owner, input }, node, choose) {
  const others = routeNames(owner) || owner.lanes.length + ' branches'
  const ports = editor.session.branchInputs(owner)
  const options = ports.map((name, i) => ({
    ...cmd(name, () => choose(i)),
    current: i === input
  }))
  const pick = ports.length ? inputPicker(options, ports[input]) : []
  return div(
    'fx-fork',
    span('unchanged', neighbour(others)),
    row('fx-added', ...pick, node, span('share', chain.branchLevel + '%'))
  )
}

export function fork(target, node, amount, choose) {
  if (target.owner?.kind === 'parallel') return extraBranch(target, node, choose)
  const { beside, division } = target
  const other = beside?.name || 'Dry'
  const level = beside || division ? 100 : chain.equalLevel(2)
  const options = [
    { ...cmd('Full', () => choose()), hint: other, current: !division },
    ...divisions.map((pair) => ({
      ...cmd(pair.name, () => choose(pair)),
      hint: pair.dry + ' → ' + other,
      current: division === pair
    }))
  ]
  const first = division ? division.dry + ' › ' + other : other
  const pick = inputPicker(options, division?.name || 'Full')
  return div(
    'fx-fork',
    row('unchanged', neighbour(first), span('share', level + '%')),
    row('fx-added', ...pick, node, amount)
  )
}

export function placement(neighbours, selected, change) {
  const options = [undefined, ...neighbours]
  const labels = options.map((m) => (m ? 'With ' + m.name : 'New split'))
  const active = labels[options.indexOf(selected)]
  const control = segments('Parallel placement', labels, active, (_, index) =>
    change(options[index])
  )
  control.classList.add('fx-locations')
  return control
}
