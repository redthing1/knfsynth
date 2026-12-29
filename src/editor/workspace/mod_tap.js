import { menu } from '../fabric/controls.js'
import { span } from '../fabric/elements.js'
import { openCommands } from '../fabric/menu.js'
import { symbol } from '../fabric/symbols.js'
import { chain } from '../model/chain.js'
import { modTapChoice } from '../model/choices.js'
import { driverId } from '../model/mod_path.js'
import { audibleItem } from './audition.js'
import { compactName, editor, get } from './context.js'
import { linkMode, modTargets, targetName, targetSummary } from './driver.js'
import { inspectCandidates } from './model_comparison.js'

export function hasTaps(source, plug) {
  return (source.modFx?.length || plug.modTap != null) && !linkMode(plug).clock
}

export function tapLabel(plug) {
  if (plug.modTap == null) return 'End'
  return plug.modTap ? compactName(get(plug.modTap)) : 'Raw'
}

function choices(source, plug) {
  const targets = modTargets(source).filter((m) => m !== plug)
  const taps = chain.modTaps(source)
  const choose = (i) => modTapChoice(editor.session, plug, taps[i].tap)
  const inspect = inspectCandidates(
    taps.map((_, i) => i),
    (i) => choose(i).hear()
  )
  return taps.map(({ stage, tap }, i) => {
    const name = stage ? 'After ' + compactName(stage) : tap === '' ? 'Raw' : 'Follow end'
    const item = audibleItem(name, () => choose(i))
    item.hint = targetSummary(targets.filter((target) => target.modTap === tap))
    if (tap == null) item.help = 'Include new effects at the end'
    item.current = tap === plug.modTap
    item.inspect = inspect
    return item
  })
}

function title(source, plug) {
  return 'Modulation tap · ' + source.name + ' · ' + targetName(plug)
}

export function tapPicker(source, plug, inPath = false) {
  const label = inPath && plug.modTap ? 'Pinned' : tapLabel(plug)
  const name = title(source, plug) + ' · ' + tapLabel(plug)
  const button = menu(name, () => choices(source, plug), span('tap-name', label), 'key mod-slot')
  button.setAttribute('aria-haspopup', 'dialog')
  button.dataset.modTap = plug.id
  button.append(symbol('down'))
  return button
}

export function tapAction(plug) {
  const source = get(driverId(plug))
  if (!source || !hasTaps(source, plug)) return
  return {
    name: 'Modulation tap…',
    hint: tapLabel(plug),
    action: (anchor) => openCommands(anchor, title(source, plug), choices(source, plug))
  }
}
