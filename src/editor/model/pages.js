import { canDrive, stackControls, tableTravel, bridgeControls } from '../../knf/patch/catalog.js'
import { isGroupControl } from './scans.js'

const unison = {
  id: 'unison',
  label: 'Unison',
  also: ['phase', 'restart'],
  dials: ['detune', 'spacing', 'wander', 'stereo', 'width'],
  owns: (k) => ['width', 'spreadX', 'spreadY'].includes(k) || Object.hasOwn(stackControls, k)
}
const scan = {
  id: 'scan',
  label: 'Scan',
  dials: ['time', 'curve', 'fade'],
  owns: (k) => Object.hasOwn(tableTravel, k),
  also: ['seek', 'row']
}
const groupScan = {
  id: 'groupScan',
  parent: scan.id,
  dials: [...scan.dials, 'spreadX', 'spreadY'],
  owns: isGroupControl
}
const pair = {
  id: 'pair',
  label: 'Pair',
  dials: ['coupling', 'interval', 'ringB', 'felt'],
  owns: (k) => Object.hasOwn(bridgeControls, k),
  also: ['mode']
}
const tone = { id: 'tone', label: 'Tone' }
const stack = { pages: [tone, unison], shared: ['level', 'pan', 'depth'] }
const table = { ...stack, pages: [...stack.pages, scan, groupScan] }
const body = { pages: [{ id: 'modes', label: 'Modes' }, pair], shared: ['mix'] }

export function scopeMode(source, view) {
  if (view === 'warp' && source.kind === 'table') return view
  if ((view === 'spectrum' || view === 'peak') && 'peakGain' in source) return view
}

export function pagesFor(m) {
  if (m?.kind === 'body') return body
  if (m?.kind === 'table') return table
  if (canDrive(m)) return stack
}

// stay on the current page when the requested dial or handle is already there.
export function pageForField(layout, current, key) {
  if (layout.shared.includes(key) || layout.pages[current].also?.includes(key)) return current
  return Math.max(
    0,
    layout.pages.findIndex((page) => page.owns?.(key))
  )
}
