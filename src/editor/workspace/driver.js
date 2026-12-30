import { audioLinks } from '../../knf/patch/catalog.js'
import { chain } from '../model/chain.js'
import { compactName, editor, get, part, val } from './context.js'

// a filter owns its input. oscillators can take several, one per wire.
export function receiving(plug) {
  return plug.kind === 'wire' ? get(plug.to) : plug
}

export function linkMode(plug) {
  if (plug.kind !== 'wire') return { short: 'FM', name: 'Filter FM' }
  const mode = audioLinks[val(plug, 'link')]
  if (!mode.clock) return mode
  const turns = val(plug, 'every')
  return turns > 1 ? { ...mode, short: 'Sync÷' + turns, name: mode.name + ' ÷ ' + turns } : mode
}

export function modPath(source, plug) {
  const s = editor.session
  return chain.modPrefix(s.p, source, plug, s.local)
}

export function modTargets(source, stage) {
  const s = editor.session
  const targets = chain.modTargets(s.p, part(source.id), source, s.local)
  return stage ? targets.filter((plug) => modPath(source, plug).includes(stage)) : targets
}

export function targetName(plug) {
  return linkMode(plug).short + ' → ' + compactName(receiving(plug))
}

export function targetSummary(targets) {
  if (!targets.length) return ''
  const rest = targets.length - 1
  return targetName(targets[0]) + (rest ? ' +' + rest : '')
}

export function modOutput(source, pin) {
  const tail = pin && source.modFx?.[modPath(source, pin).length]
  const targets = tail
    ? modTargets(source, tail)
    : modTargets(source).filter((m) => m.modTap == null)
  if (pin) targets.unshift(pin)
  return targetSummary(targets) || 'No target'
}
