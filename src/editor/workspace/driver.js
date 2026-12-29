import { audioLinks } from '../../knf/patch/catalog.js'
import { chain } from '../model/chain.js'
import { compactName, editor, get, part, val } from './context.js'

// a filter owns its input. oscillators can take several, one per wire.
export function receiving(plug) {
  return plug.kind === 'wire' ? get(plug.to) : plug
}

export function linkMode(plug) {
  return plug.kind === 'wire' ? audioLinks[val(plug, 'link')] : { short: 'FM', name: 'Filter FM' }
}

export function modTargets(source) {
  const s = editor.session
  return chain.modTargets(s.p, part(source.id), source, s.local)
}

export function targetName(plug) {
  return linkMode(plug).short + ' → ' + compactName(receiving(plug))
}

export function modOutput(source) {
  const targets = modTargets(source)
  if (!targets.length) return 'No target'
  const rest = targets.length - 1
  return targetName(targets[0]) + (rest ? ' +' + rest : '')
}
