import { inputPorts, portName } from './ports.js'
import { effectsFor } from '../../knf/patch/catalog.js'
import { cmd, div, row, span } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { browse } from '../library/browser.js'
import { chain } from '../model/chain.js'
import { groups } from '../model/groups.js'
import { bandName } from '../model/outlets.js'
import { editor, tableGroupName } from './context.js'
import { endAudition } from './audition.js'
import { scoped } from './commands.js'
import { segments } from './controls.js'
import { editGroup } from './group_picker.js'
import { insertItem, pasteEffects } from './module_items.js'
import { entries, showPicker } from './module_picker.js'

function splitInput(p, stage) {
  const { fx, index, through, part } = chain.locate(p, stage)
  const prior = fx[index - 1]
  if (prior && (prior.kind !== 'groups' || !part)) return prior.name
  return through.at(-1)?.lane.name || part?.amp.name || 'Dry sum'
}

// name the two sides of the gap as the player hears them.
function neighbours({ owner, index, band }, part) {
  const p = editor.session.p
  if (owner?.kind === 'parallel') return [splitInput(p, owner), 'Join']
  if (part?.sources.includes(owner)) {
    const group = owner.kind === 'table' && band ? tableGroupName(owner) : bandName(owner)
    return [band ? group : portName(owner), part.amp.name]
  }

  const fx = owner?.fx || p.bus
  const gap = index ?? fx.length
  const lane = owner?.kind === 'lane'
  let input = fx[gap - 1]
  if (part && input?.kind === 'groups') input = part.amp
  let left = input?.name || part?.amp.name || 'Dry sum'
  if (lane && !input) {
    const { stage } = chain.locate(p, owner)
    if (stage.kind === 'parallel') left = splitInput(p, stage)
    else {
      const ports = inputPorts(part || p).filter((port) => port.output === owner.id)
      left = ports.length === 1 ? ports[0].name : owner.name
    }
  }
  const end = lane ? owner.name + ' level' : part ? 'Level' : p.main.name
  return [left, fx[gap]?.name || end]
}

function route([from, to], parallel) {
  const edge = (name) => {
    const text = span('fx-neighbour', name)
    text.title = name
    return text
  }
  const slot = parallel ? span('fx-slot', symbol('parallel'), 'Dry + FX') : span('fx-slot', 'FX')
  return row('fx-route', edge(from), span('connector', '›'), slot, span('connector', '›'), edge(to))
}

function effects(target, part, room, newPath) {
  const { owner, index, parallel } = target
  const adding = owner?.kind === 'parallel'
  const options = []
  if (adding) options.push(cmd('Dry branch', () => newPath(owner)))
  if (room > 0) options.push(...effectsFor(part).map((kind) => insertItem(target, kind)))
  if (parallel) options.push(insertItem({ ...target, parallel: false }, 'parallel'))
  const items = [...pasteEffects(target, part, room), ...(part ? scoped(options) : options)]
  if (room > 0) items.push(cmd('Borrow FX…', () => browse('fx', target)))
  if (!parallel && index == null) {
    if (owner?.kind === 'part' && groups.canAdd(owner))
      items.push(cmd('Group sources…', () => editGroup(null, [], [], owner)))
    if (!owner && groups.canAdd(editor.session.p))
      items.push(cmd('Group parts…', () => editGroup()))
  }
  return items
}

export function chooseFx(anchor, place, part, room, newPath) {
  const { owner } = place
  const adding = owner?.kind === 'parallel'
  const name = owner?.name || 'Shared'
  const ends = neighbours(place, part)
  const label = span('fx-owner', name)
  const mode = adding
    ? span('fx-new', 'Branch ' + (owner.lanes.length + 1) + ' · ' + chain.branchLevel + '%')
    : room >= chain.splitSlots &&
      segments('Place effect', ['Series', 'Parallel'], 'Series', (_, i) => show(!!i))
  const header = div('fx-header', row('add-as', label, mode))
  const preview = div('')
  header.append(preview)
  const list = div('')
  function show(parallel) {
    endAudition()
    const remaining = room - (parallel ? chain.splitSlots : 0)
    const description = [ends[0], parallel ? 'Dry + FX' : 'FX', ends[1]].join(' › ')
    const target = { ...place, parallel, name: name + ' · ' + description }
    const options = effects(target, part, remaining, newPath)
    const before = options.find((o) => o.before)?.before
    preview.replaceChildren(route(ends, parallel))
    if (before)
      preview.append(
        row('module-listen', span('', before.name + ' · Before level'), symbol('headphones'))
      )
    entries(list, 'Effect', options)
  }
  show(false)
  showPicker(anchor, anchor.getAttribute('aria-label'), header, list)
}
