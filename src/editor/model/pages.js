import {
  isOscillator,
  isAudioDriver,
  stackControls,
  stackFields,
  waveSpread,
  tapFields,
  surfaceFields,
  tableTravel,
  bridgeControls,
  strikeControls,
  touchControls
} from '../../knf/patch/catalog.js'
import { isGroupControl } from './scans.js'

export const harmonicPages = ['A', 'B', 'Pace', 'Split']
export const pathControls = ['level', 'pan', 'stereo']

const unison = {
  id: 'unison',
  label: 'Unison',
  also: ['phase', 'restart'],
  dials: ['detune', 'spacing', 'wander', 'stereo', 'width'],
  owns: (k) =>
    ['width', 'spreadX', 'spreadY'].includes(k) ||
    Object.hasOwn(stackControls, k) ||
    Object.hasOwn(waveSpread, k) ||
    stackFields.includes(k)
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
const strike = {
  id: 'strike',
  label: 'Strike',
  dials: ['position', 'mallet', 'tune', 'stretch', 'damp'],
  owns: (k) => k === 'position' || Object.hasOwn(strikeControls, k),
  also: ['tune', 'stretch', 'damp']
}
const touch = {
  id: 'touch',
  label: 'Touch',
  dials: ['spot', 'press', 'breadth', 'decay', 'damp'],
  owns: (k) => Object.hasOwn(touchControls, k),
  also: ['mode', 'decay', 'damp']
}
const air = {
  id: 'air',
  label: 'Air',
  dials: ['air', 'airWidth', 'tune', 'decay', 'damp'],
  owns: (key) => key === 'air' || key === 'airWidth',
  also: ['tune', 'decay', 'damp']
}
const pair = {
  id: 'pair',
  label: 'Pair',
  dials: ['coupling', 'interval', 'ringB', 'felt'],
  owns: (k) => Object.hasOwn(bridgeControls, k),
  also: ['mode']
}
const tone = { id: 'tone', label: 'Tone' }
const tuning = ['pitch', 'ratio', 'offsetHz']
const wires = {
  id: 'wires',
  label: 'Links',
  dials: tuning,
  also: tuning
}
const pulse = {
  id: 'pulse',
  label: 'Pulse',
  dials: ['shape', 'skew', 'charge', 'pulseMix'],
  owns: (key) => key === 'pulsePhase',
  also: ['shape', 'skew', 'charge', 'pulseMix', 'duty']
}
const divide = {
  id: 'divide',
  label: 'Divide',
  dials: ['shape', 'phase', 'subWave', 'sub'],
  owns: (key) => key === 'subTurns' || key === 'subWave',
  also: ['shape', 'phase', 'sub']
}
const tones = [tone, unison]
const stack = { pages: [...tones, wires], shared: ['level', 'pan', 'depth'] }
const classic = { ...stack, pages: [tone, pulse, divide, unison, wires] }
const driver = { pages: [tone, { ...wires, dials: [], also: [] }], shared: stack.shared }
const table = { ...stack, pages: [...tones, scan, groupScan, wires] }
const body = {
  pages: [{ id: 'modes', label: 'Modes', also: ['position'] }, strike, touch, pair, air],
  shared: ['mix']
}
const placement = ['position', 'distance', 'balance', 'width']
const room = {
  pages: [
    { id: 'room', label: 'Time' },
    {
      id: 'place',
      label: 'Place',
      dials: placement,
      owns: (key) => ['position', 'distance', 'balance', 'wallSpan', 'ceiling'].includes(key),
      also: ['width', 'time', 'cut']
    },
    {
      id: 'walls',
      label: 'Walls',
      dials: placement,
      owns: (key) => surfaceFields.includes(key),
      also: placement
    },
    {
      id: 'absorption',
      label: 'Tone',
      dials: ['decay', 'bassTime', 'damp'],
      owns: (key) => ['bassTime', 'bassFreq', 'dampFreq'].includes(key),
      also: ['decay', 'damp', 'cut']
    }
  ],
  shared: ['size', 'mix']
}
const amp = {
  toggle: true,
  pages: [
    { id: 'envelope', label: 'Envelope' },
    {
      id: 'partStack',
      label: 'Stack',
      dials: ['stackDetune', 'stackPan'],
      owns: (key) => ['stackDetune', 'stackPan'].includes(key)
    }
  ],
  shared: ['pitch', 'pan', 'level', 'gate']
}
const delay = {
  toggle: true,
  pages: [
    { id: 'echo', label: 'Echo' },
    { id: 'taps', label: 'Taps', dials: [], owns: (key) => tapFields.includes(key) }
  ],
  shared: ['time', 'sync', 'feedback', 'tone', 'width', 'mix']
}

export function scopeMode(source, view) {
  if (['warp', 'pull', 'comb'].includes(view) && source.kind === 'table') return view
  if ((view === 'spectrum' || view === 'peak') && 'peakGain' in source) return view
}

export function pagesFor(m) {
  if (m?.kind === 'amp') return amp
  if (m?.kind === 'echo') return delay
  if (m?.kind === 'room') return room
  if (m?.kind === 'body') return body
  if (m?.kind === 'table') return table
  if (m?.kind === 'osc') return classic
  if (isOscillator(m)) return stack
  if (isAudioDriver(m)) return driver
}

// Open a new pair on the page that owns the control. Once the player is
// working on a page, stay there if it already has the requested dial.
export function pageForField(layout, current, key, opening = false) {
  const page = layout.pages[current]
  if (layout.shared.includes(key) || (!opening && page.also?.includes(key))) return current
  return Math.max(
    0,
    layout.pages.findIndex((page) => page.owns?.(key))
  )
}
