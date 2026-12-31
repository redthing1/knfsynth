import {
  hitLaunch,
  impactSources,
  isImpactSource,
  labels,
  limits
} from '../../knf/patch/catalog.js'
import { cmd, row, short, span } from '../fabric/elements.js'
import { openCommands } from '../fabric/menu.js'
import { symbol } from '../fabric/symbols.js'
import { available } from '../model/assignment.js'
import { hitPairs, grainChoice, exchangeChoice } from '../model/choices.js'
import { grainPlayers } from '../model/patch.js'
import { audibleItem } from '../workspace/audition.js'
import { grainTargets, editor, get, param, part, playsHits } from '../workspace/context.js'
import { choice, pair } from '../workspace/controls.js'
import { listenLabel } from '../workspace/listen_path.js'
import { compareItems, inspectSettings } from '../workspace/model_comparison.js'
import { moduleMenu } from '../workspace/module_items.js'
import { editInput } from '../workspace/navigation.js'
import { contactRhythm } from './contact/rhythm.js'
import { dustStrip } from './dust.js'
import { recordingItems } from './recording.js'

function connect(name, source, take) {
  if (source.id && take?.triggerFrom === source.id && playsHits(take))
    return { ...cmd(name, () => editInput(take.id)), current: true }
  const item = audibleItem(
    name,
    () => grainChoice(editor.session, source, take),
    (reader) => editInput(reader.id)
  )
  if (editor.session.local && (!take || (take.triggerFrom && take.triggerFrom !== source.id)))
    item.hint = 'Both strokes'
  return item
}

function inputs(take) {
  const owner = part(take.id)
  const items = owner.sources.filter(isImpactSource).map((m) => connect(m.name, m, take))
  const from = get(take.triggerFrom)
  if (from && !isImpactSource(from)) {
    for (const kind of impactSources) {
      if (!from.variants?.[kind]) continue
      items.push(
        audibleItem(
          'Restore ' + labels[kind],
          () => exchangeChoice(editor.session, from, kind),
          () => editInput(take.id)
        )
      )
    }
  }
  if (owner.sources.length < limits.chain) {
    for (const kind of impactSources) items.push(connect('+ ' + labels[kind], kind, take))
  }
  const pairs = hitPairs(editor.session, take)
  function pair(name, make) {
    if (!make) return
    items.push(
      cmd(name + '…', (button) =>
        openCommands(
          button,
          name,
          compareItems(recordingItems(take, make, (reader) => editInput(reader.id)))
        )
      )
    )
  }
  pair('Alternate with', pairs.alternate)
  pair('Return with', pairs.returning)
  if (from) items.push(cmd('Disconnect', () => grainChoice(editor.session, null, take).commit()))
  if (!items.length) items.push({ name: 'No hit source in this part', disabled: true })
  return items
}

export function grainDestinations(source) {
  const owner = part(source.id)
  const items = grainPlayers(owner).map((take) => connect(take.name, source, take))
  if (owner.sources.length < limits.chain) items.push(connect('+ Sample', source))
  return items
}

function chooseHits(button, take) {
  return openCommands(button, 'Hits for ' + take.name, compareItems(inputs(take)))
}

export const hitAction = (take) => cmd('Play from hits…', (button) => chooseHits(button, take))

export function launchControl(take) {
  return choice(take, 'gate', {
    arrows: false,
    pick: (value, button) => {
      // Keep the current sound until there is a hit source to play it.
      if (value === hitLaunch && !isImpactSource(get(take.triggerFrom)))
        return chooseHits(button, take)
      param(take, 'gate').set(value)
    }
  })
}

export function grainInput(take) {
  const source = get(take.triggerFrom)
  const active = isImpactSource(source)
  const label = active ? source.name : source ? 'Parked' : '+ Input'
  const pick = moduleMenu(
    'Hits for ' + take.name,
    () => inputs(take),
    span('source-name', label),
    'key trigger-source'
  )
  pick.append(symbol('down'))
  const link = row('grain-trigger grain-input', pick)
  if (!active) {
    link.append(span('pair-name', 'No trigger'))
    return link
  }
  listenLabel(pick, source)
  const edit = short(
    'Edit ' + source.name + ' and ' + take.name + ' together',
    '↗',
    () => editInput(take.id),
    'flat'
  )
  const strip =
    source.kind === 'contact' ? contactRhythm(source, take) : dustStrip(source, { take })
  const strokes =
    available(editor.session, take, 'direction') &&
    choice(take, 'direction', {
      arrows: false,
      icon: 'down',
      inspect: inspectSettings(take, 'direction')
    })
  const rule = row('grain-rule', strokes, pair(take, 'first'), pair(take, 'every'))
  link.append(strip, rule, edit)
  return link
}

export function grainOutput(source) {
  const targets = grainTargets(source)
  if (!targets.length) return
  const first = targets[0]
  if (targets.length === 1) {
    const button = short(
      'Edit ' + source.name + ' and ' + first.name + ' together',
      'Grains → ' + first.name,
      () => editInput(first.id),
      'key grain-output'
    )
    return listenLabel(button, first)
  }
  return moduleMenu(
    'Trigger grains',
    () => grainDestinations(source),
    'Grains → ' + targets.length,
    'key grain-output'
  )
}
