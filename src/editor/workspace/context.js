import { bandName, outletName, separated } from '../model/outlets.js'
import { field, grainPlayers, hitReaders, incoming, motionSource, paths } from '../model/patch.js'
import { playsGrains } from '../model/hit_pattern.js'
import { harmonicRange } from '../model/harmonics.js'
import { frameAt, transition } from '../model/wavetable.js'
import {
  clockedSteps,
  readsHits,
  fields,
  hasPeakBand,
  peakControls,
  shapes
} from '../../knf/patch/catalog.js'
import { Parameter } from '../fabric/parameter.js'
import { basePitch } from '../model/notes.js'
import { axes } from '../model/resonator.js'
import { bank } from '../model/bank.js'
import { contact } from '../model/contact.js'
import { recall } from './recall.js'

// one workspace per window. selecting a document also selects its view and undo history.
export function workspaceState() {
  return {
    preferences: null,
    documents: null,
    redraw: null,
    current: null,
    // A narrow screen swaps panels. It must never change the saved split.
    dockMode: 'split',
    get folded() {
      if (this.dockMode === 'single') return !this.view.raised
      return this.view.fold || (this.dockMode === 'compact' && !this.view.raised)
    },
    set folded(value) {
      if (this.dockMode === 'split' || (this.dockMode === 'compact' && !value))
        this.view.fold = value
      this.view.raised = this.dockMode !== 'split' && !value
    },
    get session() {
      return this.current?.s
    },
    get view() {
      return this.current?.v
    },
    host: null,
    audio: null,
    midiInput: null,
    layout: recall.layouts[0],
    playing: false,
    sleeping: false,
    hover: null,
    comparison: null
  }
}

export const editor = workspaceState()
const controller = (name) => new Parameter({ name, min: 0, max: 127, initial: 0, step: 1 })
export const pressure = controller('Pressure')
export const wheel = controller('Wheel')

export const clipboard = {
  part: null,
  pad: null,
  motion: null,
  response: null,
  cycle: null,
  contacts: null,
  ring: null,
  source: null,
  processor: null
}

const color = (m) => (m.color ? 'var(--knf-' + m.color + ')' : 'var(--knf-muted)')
const tint = (n, m) => {
  n.style.setProperty('--ink', color(m))
  return n
}

const get = (id) => editor.session.byId.get(id)
export const getSource = (id) => motionSource(get(id))
const part = (id) => editor.session.owners.get(id)
export const targetPad = (id) => (get(id)?.kind === 'pad' ? id : part(id)?.pad)
export const tempo = () => editor.audio?.info?.hostBpm || editor.session.p.seq.bpm
function val(m, k) {
  const held = editor.comparison
  if (k === 'on' && held && held.node === m && held.scope === editor.session.scopeFor(m))
    return held.value
  return editor.session.val(m, k)
}
const param = (m, k) => editor.session.param(m, k)

export { referenceKey } from '../model/notes.js'

export function soundingPitch(b, info, scope) {
  // The playing voice already includes transposition, part tuning and motion.
  const played = b && info?.timing?.[b.id]?.pitch
  return played ?? basePitch(editor.session, b, scope)
}

export function routeNames(stage) {
  const names = stage.lanes.map((lane) => lane.name)
  if (names.some((n) => /^Branch [0-9]+$/.test(n))) return ''
  const all = names.join(' + ')
  return all.length <= 28 ? all : names[0] + ' +' + (names.length - 1)
}

export function compactName(m) {
  if (m.kind === 'wire')
    return compactName(get(m.from)) + ' → ' + (m.to ? compactName(get(m.to)) : '…')
  if (m.kind === 'parallel' && /^Parallel( \d+)?$/.test(m.name)) return 'Split'
  return m.name
    .replace(/^Oscillator(?= |$)/, 'Osc')
    .replace(/^Pulse train(?= |$)/, 'Pulse')
    .replace(/^Frequency Shifter(?= |$)/, 'Shifter')
}

// routing is shared across strokes. the harmonics feeding a path can differ.
export function outputName(m, outlet, brief = false) {
  const band = outlet === 'band' && m.kind === 'table' && tableGroupName(m, true)
  return outletName(m, outlet, { band, brief })
}

export function sourceName(send, brief = false) {
  return send.from ? outputName(get(send.from), send.outlet, brief) : ''
}

function partLabels(b) {
  const pad = get(b.pad)?.name
  return pad && pad !== b.name ? [pad, b.name] : [b.name]
}

export function partName(b) {
  return partLabels(b).join(' · ')
}

export function routeGroupName({ part, pad }) {
  return part ? partName(part) : (pad?.name ?? 'Shared')
}

export function sendName(send, brief = false) {
  const owner = part(send.id)
  const source = sourceName(send, brief && owner.sources.length === 1)
  return [partName(owner), source].filter(Boolean).join(' · ')
}

function strokeLabel(s, scope = s.scope) {
  if (!scope) return 'Shared'
  if (scope === 'both') return 'both strokes'
  return scope === 'A' ? s.padData.main : s.padData.alt
}

function signal(m, k, controls) {
  return controls?.[m.id]?.[fields[m.kind].indexOf(k)] ?? val(m, k)
}

export function sounding(m, k, info) {
  return info?.scan?.[m.id]?.[k] ?? signal(m, k, info?.controls)
}

export function waveSettings(node, info) {
  const settings = { kind: node.kind, id: node.id, follows: node.follows }
  if (node.kind === 'wire') {
    settings.from = node.from
    settings.to = node.to
    settings.modTap = node.modTap
  }
  for (const key of fields[node.kind]) settings[key] = sounding(node, key, info)
  const drawing = shapes[node.kind]?.key
  if (drawing) settings[drawing] = val(node, drawing)
  return settings
}

export function partSelection(b) {
  return (editor.view.frames[b.id + '.stack'] ??= { i: 0 })
}

export function stackSelection(m) {
  return editor.view.frames[m.id + '.unison']
}

// keep the selected ring when comparing the two strokes.
export function pairedBody(m) {
  if (val(m, 'coupling') || val(m, 'aim') || val(m, 'pickup')) return true
  return editor.session.p.links.some(
    ({ to, key }) => to === m.id && (key === 'aim' || key === 'coupling' || key === 'pickup')
  )
}

export function modeSelection(m) {
  return (editor.view.frames[m.id + '.mode'] ??= { mode: axes[0], i: 0 })
}

export function playsHits(m) {
  return playsGrains(editor.session, m)
}

export function contactOwner(m) {
  const source = playsHits(m) ? get(m.triggerFrom) : m
  if (source?.kind === 'contact') return source
}

export function grainTargets(m) {
  return grainPlayers(part(m.id), m).filter(playsHits)
}

export function hitTargets(m) {
  return hitReaders(editor.session.p, part(m.id), m).filter((n) => playsHits(n) || readsHits(n))
}

export function stepLinks(m, path) {
  const { session, view } = editor
  const links = paths(session.p, m.id).filter((l) => l.from === m.id)
  const selected = view.stepUnits.get(m.id) ?? links.find((l) => path?.has(l.id))?.id
  const link =
    selected === undefined && (links.length === 1 || clockedSteps(m))
      ? links[0]
      : links.find((l) => l.id === selected)
  return { links, link }
}

export function contactSelection(m) {
  const id = editor.session.frameKey(m, 'contact')
  const selected = (editor.view.frames[id] ||= { i: 0 })
  const count = val(m, 'contacts').length
  if (selected.count !== count)
    Object.assign(selected, contact.select(selected, count, Math.min(selected.i, count - 1)))
  return selected
}

// Showing a partial shouldn't save an editor selection.
const initialPartial = new WeakMap()
export function partialSelection(m, editing = false) {
  const key = editor.session.frameKey(m, 'partial')
  const drawing = val(m, 'partials')
  let v = editor.view.frames[key]
  if (!v) {
    if (!initialPartial.has(drawing)) initialPartial.set(drawing, bank.strongest(drawing))
    v = { mode: 'Level', i: initialPartial.get(drawing), left: 0 }
    if (editing) editor.view.frames[key] = v
  }
  v.i = Math.min(v.i, drawing.group.length - 1)
  v.anchor = Math.min(v.anchor ?? v.i, drawing.group.length - 1)
  if (drawing.points.length === 1 && v.mode === 'Curves') v.mode = 'Level'
  return v
}

export function cycleSelection(m) {
  const index = editor.view.frames[editor.session.frameKey(m, 'cycle')]
  return frameAt(val(m, 'cycles'), index, val(m, 'seek') * 0.01, val(m, 'row') * 0.01)
}

function tableGroup(m) {
  const cycles = m.locals ? field(m, 'cycles', m.locals[editor.session.local]) : val(m, 'cycles')
  return cycles.group
}

export function peakInUse(m) {
  const s = editor.session
  if (separated(m) || part(m.id)?.sends?.some((send) => send.from === m.id && send.outlet))
    return true
  if (s.monitor === m.id && (s.band === 'band' || s.band === 'rest')) return true
  return Object.keys(peakControls).some(
    (key) => val(m, key) !== peakControls[key].initial || incoming(s.p, m.id, key).length
  )
}

export function offerBand(m) {
  if (!hasPeakBand(m.kind)) return hasBand(m)
  // keep an untouched oscillator a single item in the send picker.
  const id = m.id + '.scope'
  return (
    editor.view.frames[id] === 'peak' ||
    editor.view.together?.scopes?.[id] === 'peak' ||
    peakInUse(m)
  )
}

export function hasBand(m) {
  return !!bandName(m) && (m.kind !== 'table' || !!tableGroup(m))
}

// A split has two addresses even when both ends belong to one oscillator.
export function selectedPort(m) {
  if (!m || !separated(m)) return ''
  if (!hasBand(m)) return 'rest'
  const v = editor.view
  const page = (v.together || v).pages.get(m.id)
  if (page === 'scan' || page === 'groupScan') return page === 'scan' ? 'rest' : 'band'
  return v.bandPorts.has(m.id) ? 'band' : 'rest'
}

export function tableGroupName(m, compact = false) {
  const band = tableGroup(m)
  return band ? (compact ? 'H ' : 'Group ') + harmonicRange(...band) : 'Group off'
}

export function frameView(m) {
  const key = editor.session.frameKey(m, 'spectrum')
  return (editor.view.frames[key] ||= { mode: 'Wave', i: 1 })
}

export function betweenFrames(m) {
  const v = frameView(m)
  if (v.mode !== 'Between') return
  const { row, i } = cycleSelection(m)
  return transition(val(m, 'cycles').rows[row].frames, i, v.fraction)
}

export function harmonicSelection(m) {
  const v = frameView(m)
  const { row, i } = cycleSelection(m)
  const grid = val(m, 'cycles')
  const { samples } = grid.rows[row].frames[i]
  const total = samples.length / 2 - 1
  v.i = Math.min(v.i, total)
  v.last = Math.min(total, Math.max(v.i, v.last ?? v.i))
  return { v, total, samples, aligned: grid.blend === 'aligned' }
}

export { color, tint, get, part, val, param, strokeLabel, signal }
