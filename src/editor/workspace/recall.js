import {
  shapes,
  defs,
  isOscillator,
  eqBands,
  limits as patchLimits
} from '../../knf/patch/catalog.js'
import { stackView } from '../model/stack.js'
import { separated } from '../model/outlets.js'
import { performanceLanes } from '../model/pattern_lane.js'
import { axes } from '../model/resonator.js'
import { bendFields } from '../model/envelope_shape.js'
import { harmonicPages, pagesFor, scopeMode } from '../model/pages.js'
import { bank } from '../model/bank.js'
import { chainNodes, constituents, dockedTargets, isSource } from '../model/patch.js'

// Comparison files keep references to controls, never a second set of
// their values. Rebuild the layout for the receiving window. Leave pixel
// sizes, the undo stack, held keys, solo and transport state on this machine.
const layouts = ['Desk', 'Time', 'Ranges']
function panels(s) {
  const tabs = ['Motion', 'Routes', 'Strip']
  if (s.p.mods.some((m) => m.kind === 'repeat')) tabs.push('Repeat')
  return [...tabs, 'Pattern', s.kit ? 'Kit' : 'Keys']
}

const switches = ['fold', 'tall', 'showMod', 'rangeKey']
const limits = {
  first: [12, 72],
  note: [12, 108],
  zoom: [60, 8000],
  hold: [60, 4000],
  rangeVel: [1, 127],
  rangeNote: [0, 127]
}

function capture(s, v, layout) {
  const { focus, desk, collapsed, drawingId, together, frames, event, lockMod } = v
  const { aux, follow, fold, route } = v.returnTo || v
  const strips = Array.from(v.strips || [], ([scope, { paths }]) => ({ scope, paths }))
  const group = together && {
    title: together.title,
    ...(together.from ? { from: together.from } : {}),
    ...(together.receiver ? { receiver: together.receiver } : {}),
    ...(together.response ? { response: true } : {}),
    paths: together.paths,
    ...(together.pages ? { pages: [...together.pages] } : {}),
    back: together.previous.focus,
    pad: together.previous.pad
  }
  const options = {}
  for (const k of [...switches, ...Object.keys(limits)]) options[k] = v[k]
  const selection = {}
  for (const [key, x] of Object.entries(frames)) {
    if (key.endsWith('.unison')) {
      const m = s.byId.get(key.split('.')[0])
      if (isOscillator(m)) selection[key] = stackView(m, x)
      continue
    }
    selection[key] = typeof x === 'object' ? { mode: x.mode, i: x.i } : x
    if (x?.mode === 'Between') selection[key].fraction = x.fraction
    if (key.endsWith('.mode') && x?.partner) selection[key].partner = true
  }
  return {
    layout,
    aux,
    pad: s.pad,
    stroke: s.scope,
    focus,
    ...(desk.owner && desk.owner !== v.part ? { owner: desk.owner } : {}),
    kept: [...desk.kept],
    slots: [...desk.current.slots],
    ...(v.pages?.size ? { pages: [...v.pages] } : {}),
    ...(v.bandPorts?.size ? { bandPorts: [...v.bandPorts] } : {}),
    collapsed: [...collapsed],
    strips,
    group,
    drawingId,
    frames: selection,
    follow,
    route,
    event,
    lockMod,
    noteLane: v.noteLane,
    ...(v.rule ? { rule: v.rule } : {}),
    ...options,
    fold
  }
}

const array = (a) => (Array.isArray(a) ? a : [])
const paths = (a) =>
  array(a).filter((x) => typeof x === 'string' && /^(n[1-9]\d*|main)\.[a-zA-Z]+\d*$/.test(x))
// Treat display preferences as hints. Unknown controls or a stale
// selection must never prevent two valid patches from opening.
function apply(s, v, r) {
  if (!r || typeof r !== 'object') return
  const { p } = s
  if (s.kit && p.pads.some((d) => d.id === r.pad))
    s.select(r.pad, ['A', 'B'].includes(r.stroke) ? r.stroke : '')
  const parts = r.group && !s.local ? s.p.parts : s.group
  const editors = new Set(
    [...parts.flatMap(constituents), ...chainNodes(p.bus), p.main]
      .filter((m) => m.kind !== 'lane' && m.kind !== 'feed')
      .map((n) => n.id)
  )
  const focus = (x) => (editors.has(s.panelId(x)) ? x : s.group[0].sources[0].id)
  const part = (id) => s.owners.get(s.panelId(id))?.id || 'bus'
  const ids = (a) => Array.from(new Set(array(a).filter((id) => editors.has(id))))
  v.focus = focus(r.focus)
  v.part = part(v.focus)
  v.desk.kept = ids(r.kept)
  v.desk.current.slots = ids(r.slots)
  if (r.owner === 'bus' || s.group.some((b) => b.id === r.owner)) v.desk.enter(s, r.owner)
  function pages(view) {
    // older comparisons only remembered the unison tab.
    const entries = view.pages ?? ids(view.stacks).map((id) => [id, 'unison'])
    const selected = new Map()
    for (const entry of array(entries)) {
      if (!Array.isArray(entry)) continue
      const [id, tab] = entry
      const m = s.byId.get(id)
      if (!m || (!editors.has(id) && m.kind !== 'env')) continue
      const bend = (m.kind === 'amp' || m.kind === 'env') && Object.hasOwn(bendFields, tab)
      const band = m.kind === 'eq' && eqBands.some((b) => b.freq === tab)
      if (bend || band || pagesFor(m)?.pages.some((page) => page.id === tab)) selected.set(id, tab)
    }
    return selected
  }
  v.pages = pages(r)
  v.bandPorts = new Set(ids(r.bandPorts).filter((id) => separated(s.byId.get(id))))
  v.collapsed = new Set(
    array(r.collapsed).filter((id) => {
      if (typeof id !== 'string') return false
      if (id.endsWith('/direct')) return s.byId.get(id.slice(0, -7))?.kind === 'groups'
      return ['parallel', 'groups', 'lane'].includes(s.byId.get(id)?.kind)
    })
  )
  if (panels(s).includes(r.aux)) v.aux = r.aux
  if (s.byId.get(r.rule)?.kind === 'repeat') v.rule = r.rule
  for (const k of switches) if (typeof r[k] === 'boolean') v[k] = r[k]
  for (const [k, [lo, hi]] of Object.entries(limits)) {
    if (Number.isInteger(r[k]) && r[k] >= lo && r[k] <= hi) v[k] = r[k]
  }
  if (s.byId.get(r.event)?.kind === 'event') v.event = r.event
  if (performanceLanes(s.p).some((m) => m.id === r.lockMod)) v.lockMod = r.lockMod
  if (['pitch', 'high', 'low'].includes(r.noteLane)) v.noteLane = r.noteLane
  const f = r.follow
  const from = s.byId.get(f?.from)
  if (s.byId.get(r.route)?.kind === 'route') v.route = r.route
  if (isSource(from)) {
    v.follow = { from: f.from }
    if (typeof f.mode === 'string') v.follow.mode = f.mode
    if (
      from.kind === 'variation' &&
      Number.isInteger(f.position) &&
      f.position >= 0 &&
      f.position < from.slots
    )
      v.follow.position = f.position
  } else if (
    (editors.has(f?.to) ||
      dockedTargets.has(s.byId.get(f?.to)?.kind) ||
      ['lane', 'feed', 'wire'].includes(s.byId.get(f?.to)?.kind)) &&
    typeof f.key === 'string' &&
    defs[s.byId.get(f.to).kind][f.key]?.span
  ) {
    v.follow = { to: f.to, key: f.key }
    if (f.mode === 'Details') v.follow.mode = f.mode
  }
  v.strips = new Map()
  for (const a of array(r.strips)) {
    if (typeof a?.scope === 'string' && /^[01]-(?:n\d+)?-[AB]?$/.test(a.scope))
      v.strips.set(a.scope, { paths: paths(a.paths), chosen: [], scroll: 0 })
  }
  for (const [key, x] of Object.entries(r.frames || {})) {
    const [id, suffix] = key.split('.')
    if (!editors.has(id)) continue
    if (!suffix) {
      const page = Number.isInteger(x) ? ['A', 'B', 'Split'][x] : x
      if (harmonicPages.includes(page)) v.frames[id] = page
    } else if (suffix === 'unison' && isOscillator(s.byId.get(id))) {
      const view = stackView(s.byId.get(id), x)
      if (view) v.frames[id + '.unison'] = view
    } else if (suffix === 'scope' || suffix === 'peaks') {
      const mode = suffix === 'scope' ? x : x === true ? 'spectrum' : x === 'edit' ? 'peak' : null
      if (scopeMode(s.byId.get(id), mode)) v.frames[id + '.scope'] = mode
    } else if (
      suffix === 'mode' &&
      axes.includes(x?.mode) &&
      Number.isInteger(x.i) &&
      x.i >= 0 &&
      x.i < patchLimits.modes
    ) {
      v.frames[key] = { mode: x.mode, i: x.i }
      if (x.partner === true) v.frames[key].partner = true
    } else if (
      /^(?:field|cycle)[01](?:n\d+[AB])?$/.test(suffix) &&
      Number.isInteger(x) &&
      x >= 0 &&
      x < (suffix.startsWith('cycle') ? patchLimits.tableFrames : patchLimits.frames)
    )
      v.frames[key] = x
    else if (
      /^contact[01](?:n\d+[AB])?$/.test(suffix) &&
      Number.isInteger(x?.i) &&
      x.i >= 0 &&
      x.i < patchLimits.contacts
    )
      v.frames[key] = { i: x.i }
    else if (
      /^spectrum[01](?:n\d+[AB])?$/.test(suffix) &&
      ['Wave', 'Level', 'Phase', 'Between'].includes(x?.mode) &&
      Number.isInteger(x.i) &&
      x.i > 0 &&
      x.i < patchLimits.tableSamples / 2
    ) {
      v.frames[key] = { mode: x.mode, i: x.i }
      if (x.mode === 'Between' && Number.isFinite(x.fraction) && x.fraction >= 0 && x.fraction <= 1)
        v.frames[key].fraction = x.fraction
    } else if (
      (suffix === 'partial' || /^partial[01](?:n\d+[AB])?$/.test(suffix)) &&
      bank.modes.includes(x?.mode) &&
      Number.isInteger(x.i) &&
      x.i >= 0 &&
      x.i < patchLimits.partials
    ) {
      const activeKey = suffix === 'partial' ? s.frameKey(s.byId.get(id), 'partial') : key
      v.frames[activeKey] = { mode: x.mode, i: x.i, left: 0 }
    }
  }
  if ((r.drawingId ?? r.bankId) === v.focus && shapes[s.byId.get(v.focus)?.kind]?.editor)
    v.drawingId = v.focus
  if (r.group && typeof r.group.title === 'string') {
    const id = focus(r.group.back)
    if (
      (dockedTargets.has(s.byId.get(r.focus)?.kind) || isSource(s.byId.get(r.focus))) &&
      paths(r.group.paths).some((path) => path.startsWith(r.focus + '.'))
    )
      v.focus = r.focus
    v.together = {
      title: r.group.title.slice(0, 100),
      ...(isSource(s.byId.get(r.group.from)) ? { from: r.group.from } : {}),
      ...(s.byId.has(r.group.receiver) ? { receiver: r.group.receiver } : {}),
      ...(r.group.response === true ? { response: true } : {}),
      ...(r.group.pages || r.group.stacks ? { pages: pages(r.group) } : {}),
      paths: paths(r.group.paths),
      previous: { focus: id, part: part(id), pad: r.group.pad || s.owners.get(id)?.pad }
    }
  }
  if (layouts.includes(r.layout)) return r.layout
}

export const recall = { capture, apply, layouts, panels }
