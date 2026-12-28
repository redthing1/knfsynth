import { audioLinks, canDrive, stackControls } from '../../knf/patch/catalog.js'
import { math } from '../../host/wasm/module.js'
import { bipolar } from './patch.js'

// one route in isolation. a macro used as a depth control has a known
// setting, while a moving depth source can traverse its full range.
export function reach(s, link) {
  const source = s.byId.get(link.from)
  const target = s.byId.get(link.to)
  if (!s.val(link, 'on') || source.on === 0 || s.val(target, 'on') === 0) return

  const via = s.byId.get(link.via)
  let low = 1,
    high = 1
  if (via?.kind === 'macro') low = high = via.value * 0.01
  else if (via) {
    low = bipolar(via) ? -1 : 0
    if (via.on === 0) low = high = 0
  }

  const values = {
    amount: s.val(link, 'amount'),
    scale: s.val(link, 'scale'),
    curve: s.val(link, 'curve'),
    viaAmount: s.val(link, 'viaAmount')
  }
  return math.reach(
    target.kind,
    link.key,
    s.val(target, link.key),
    values,
    bipolar(source),
    low,
    high
  )
}

export function hasDirect(s, m) {
  if (s.val(m, 'level') > 0) return true
  const links = s.targets.get(m.id + '.level')
  return !!links?.some((l) => reach(s, l)?.[1] > 0)
}

export function oscillatorUse(s, m, key) {
  if (!canDrive(m)) return
  if (key === 'depth' && !m.to) return { idle: true, label: 'No target' }
  const mode = m.to && audioLinks[s.val(m, 'link')]
  if (mode && key === 'depth') return { label: mode.short + ' → ' + s.byId.get(m.to).name }
  if (mode && key === 'level') return { label: 'Direct to amp' }
  if (!Object.hasOwn(stackControls, key)) return
  if (key !== 'unison' && s.val(m, 'unison') === 1) return { idle: true, label: 'One voice' }
  const clock = mode?.id === 'sync'
  if (mode && (clock || key === 'stereo')) {
    const audible = hasDirect(s, m)
    return {
      idle: !audible,
      label: audible ? 'Direct only' : clock ? 'Sync uses centre pitch' : 'Direct is off'
    }
  }
}
