import {
  hitClocks,
  hitLaunch,
  impactSources,
  isImpactSource,
  labels,
  limits,
  readsHits
} from '../../knf/patch/catalog.js'
import { cmd, row, short, span } from '../fabric/elements.js'
import { openCommands } from '../fabric/menu.js'
import { symbol } from '../fabric/symbols.js'
import { hitPairs, hitChoice, exchangeChoice } from '../model/choices.js'
import { grainPlayers, paths } from '../model/patch.js'
import { audibleItem } from '../workspace/audition.js'
import { editor, get, hitTargets, param, part, playsHits, val } from '../workspace/context.js'
import { choice, pair } from '../workspace/controls.js'
import { listenLabel } from '../workspace/listen_path.js'
import { live, motion } from '../workspace/live.js'
import { compareItems, inspectSettings } from '../workspace/model_comparison.js'
import { moduleMenu } from '../workspace/module_items.js'
import { editInput } from '../workspace/navigation.js'
import { contactRhythm } from './contact/rhythm.js'
import { dustStrip } from './dust.js'
import { recordingItems } from './recording.js'

function connect(name, source, target, home) {
  if (source.id && target.triggerFrom === source.id && (playsHits(target) || readsHits(target)))
    return { ...cmd(name, () => editInput(target.id)), current: true }
  const s = editor.session
  const make = () => hitChoice(s, source, target, home)
  // A new movement has no destination to audition yet.
  const kind = typeof target === 'string' ? target : target.kind
  if (hitClocks[kind] && (!target.id || !paths(s.p, target.id).length))
    return cmd(name, () => editInput(make().commit().id))
  const item = audibleItem(name, make, (reader) => editInput(reader.id))
  if (
    kind === 'take' &&
    s.local &&
    (!target.id || (target.triggerFrom && target.triggerFrom !== source.id))
  )
    item.hint = 'Both strokes'
  return item
}

function recordings(items, take) {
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
}

function inputs(target) {
  const s = editor.session
  const sample = target.kind === 'take'
  const parts = sample ? [part(target.id)] : s.group
  const sources = parts.flatMap((b) => b.sources.filter(isImpactSource))
  const items = sources.map((m) => {
    const item = connect(m.name, m, target)
    if (sources.some((n) => n !== m && n.name === m.name)) item.hint = part(m.id).name
    return item
  })
  const from = get(target.triggerFrom)
  if (from && !isImpactSource(from)) {
    for (const kind of impactSources) {
      if (!from.variants?.[kind]) continue
      items.push(
        audibleItem(
          'Restore ' + labels[kind],
          () => exchangeChoice(s, from, kind),
          () => editInput(target.id)
        )
      )
    }
  }
  const space = (b) => b.sources.length < limits.chain
  const home = !sample && s.recentPart && space(s.recentPart) ? s.recentPart : parts.find(space)
  if (home) {
    for (const kind of impactSources) {
      const item = connect('+ ' + labels[kind], kind, target, home)
      if (parts.length > 1) item.hint = home.name
      items.push(item)
    }
  }
  if (sample) recordings(items, target)
  if (from) items.push(cmd('Disconnect', () => hitChoice(s, null, target).commit()))
  if (!items.length) items.push({ name: 'No hit source', disabled: true })
  return items
}

export function hitDestinations(source) {
  const owner = part(source.id)
  const { mods } = editor.session.p
  const readers = [...grainPlayers(owner), ...mods.filter((m) => hitClocks[m.kind])]
  const items = readers.map((m) => connect(m.name, source, m))
  const add = []
  if (owner.sources.length < limits.chain) add.push('take')
  if (mods.length < limits.modulators) add.push(...Object.keys(hitClocks))
  for (const kind of add) {
    const item = connect('+ ' + labels[kind], source, kind)
    if (items.length === readers.length && readers.length) item.separate = true
    items.push(item)
  }
  return items
}

function chooseHits(button, target) {
  return openCommands(button, 'Hits for ' + target.name, compareItems(inputs(target)))
}

export const hitAction = (m) => cmd('Play from hits…', (button) => chooseHits(button, m))

export function launchControl(m) {
  const { key, value } = hitClocks[m.kind] ?? { key: 'gate', value: hitLaunch }
  return choice(m, key, {
    arrows: false,
    pick: (next, button) => {
      if (next === value && !isImpactSource(get(m.triggerFrom))) return chooseHits(button, m)
      param(m, key).set(next)
    }
  })
}

export function hitInput(m) {
  const source = get(m.triggerFrom)
  const active = isImpactSource(source)
  const label = active ? source.name : source ? 'Parked' : '+ Input'
  const pick = moduleMenu(
    'Hits for ' + m.name,
    () => inputs(m),
    span('source-name', label),
    'key trigger-source'
  )
  pick.append(symbol('down'))
  const sample = m.kind === 'take'
  const link = row(sample ? 'grain-trigger grain-input' : 'trigger-fields hit-clock', pick)
  if (!sample) {
    live(link, () => {
      link.hidden = !readsHits(m)
    })
    let until = -1
    motion(pick, (info) => {
      if (info.levels?.[m.id]?.output) until = info.seconds + 0.12
      pick.classList.toggle('fired', m.on && info.seconds < until && info.seconds >= until - 0.12)
    })
  }
  if (!active) return link
  listenLabel(pick, source)
  const edit = short(
    'Edit ' + source.name + ' and ' + m.name + ' together',
    '↗',
    () => editInput(m.id),
    'flat'
  )
  if (sample)
    link.append(
      source.kind === 'contact' ? contactRhythm(source, m) : dustStrip(source, { take: m })
    )
  const strokes =
    source.kind === 'contact' &&
    val(source, 'clock') &&
    choice(m, 'direction', {
      arrows: false,
      icon: sample ? 'down' : null,
      inspect: inspectSettings(m, 'direction')
    })
  link.append(row('grain-rule', strokes, pair(m, 'first'), pair(m, 'every')), edit)
  return link
}

export function hitOutput(source) {
  const targets = hitTargets(source)
  if (!targets.length) return
  const first = targets[0]
  const prefix = targets.every((m) => m.kind === 'take') ? 'Grains → ' : 'Hits → '
  if (targets.length === 1) {
    const button = short(
      'Edit ' + source.name + ' and ' + first.name + ' together',
      prefix + first.name,
      () => editInput(first.id),
      'key grain-output'
    )
    return listenLabel(button, first)
  }
  return moduleMenu(
    'Hits from ' + source.name,
    () => targets.map((m) => cmd(m.name, () => editInput(m.id))),
    prefix + targets.length,
    'key grain-output'
  )
}
