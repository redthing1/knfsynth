import { filterEngines, carries, limits, groupPath, scansContour } from '../../knf/patch/catalog.js'
import { Parameter } from '../fabric/parameter.js'
import { available } from './assignment.js'
import { fitPath, macroPath } from './macro_path.js'
import { changes as edits } from './changes.js'
import { addMod, processResponse, route } from './compose.js'
import {
  address,
  lookup,
  motionSource,
  paths,
  soleTarget,
  read,
  title,
  spec,
  targetTypes,
  unique
} from './patch.js'

// The working strip, a relative edit and a macro have different lifetimes.
// Only a named view or a musical change becomes part of the patch.
function control(s, path) {
  const [id, key] = path.split('.')
  const m = s.byId.get(id)
  if (
    !m ||
    !available(s, m, key) ||
    ['transport', 'event', 'input'].includes(m.kind) ||
    path !== address(m, key) ||
    key === 'on' ||
    key === 'sync' ||
    key === groupPath.sync
  )
    return
  const d = spec(s.p, m, key)
  if (!d || d.options || !Number.isFinite(m[key]) || !Number.isFinite(d.min)) return
  const owner = s.owners.get(m.kind === 'route' ? m.to : id)
  if ((owner?.pad && owner.pad !== s.pad) || (m.kind === 'pad' && s.pad !== m.id)) return
  return { m, key, path, d, owner }
}

function macroTargets(s, m) {
  const routes = paths(s.p, m.id)
  const keys = new Set()
  const names = []
  for (const link of routes) {
    const first = s.byId.get(link.to)
    const next = link.key === 'seek' && scansContour(first) && soleTarget(s.p, first.id)
    const end = next || link
    const target = s.byId.get(end.to)
    keys.add(target.kind === 'combine' ? target.name : spec(s.p, target, end.key).name)
    const path = title(s.p, target, end.key)
    const input = link.via === m.id && motionSource(s.byId.get(link.from))
    names.push(input ? input.name + ' → ' + path : path)
  }
  // Distinguish a macro scaling a gesture from the position it moves.
  const from = routes[0]?.from
  const depth = keys.size === 1 && routes.every((l) => l.via === m.id && l.from === from)
  const fields = depth ? motionSource(s.byId.get(from)).name + ' depth' : [...keys].join(' · ')
  const count = keys.size > 2 || (keys.size === 2 && fields.length > 15)
  const caption = count ? routes.length + ' routes' : fields || 'Unassigned'
  return { caption, hint: names.join('\n') }
}

function collect(s, paths) {
  return Array.from(new Set(paths))
    .map((id) => control(s, id))
    .filter(Boolean)
}

const eligible = (c) => targetTypes.has(c.m.kind) && c.d.span
function matching(s, c) {
  return collect(
    s,
    Array.from(s.byId.values())
      .filter(
        (m) =>
          (m.kind === c.m.kind ||
            (filterEngines.includes(c.m.kind) &&
              filterEngines.includes(m.kind) &&
              carries(c.m.kind, m.kind, c.key))) &&
          (m.kind !== 'route' ||
            (m.key === c.m.key && s.byId.get(m.to)?.kind === s.byId.get(c.m.to)?.kind))
      )
      .map((m) => address(m, c.key))
  )
}
// All deltas are computed from the original values on pointer-down.
// At a clamp the offsets must recover on the way back. Drags form one undo.
function trim(s, items, show = () => {}) {
  const { d } = items[0]
  const good = new Set(matching(s, items[0]).map((c) => c.path))
  if (!items.every((c) => good.has(c.path))) throw Error('Choose the same control on each module')
  const octave = d.log && !d.logPitch
  const span = d.logPitch ? 24 : octave ? 2 : Math.min(d.span || Infinity, (d.max - d.min) * 0.5)
  const convert = (v, x) => (d.log ? v * 2 ** (x / (octave ? 1 : 12)) : v + x)
  const format = (x) =>
    octave
      ? '× ' + Number((2 ** x).toFixed(3))
      : (x > 0 ? '+' : '') + Number(x.toFixed(2)) + ' ' + (d.logPitch ? 'st' : d.unit)
  let baseline = null
  const finish = (cancel) => {
    if (!baseline) return
    baseline = null
    s.finish(cancel || delta.value === 0)
    delta.set(0, true)
  }
  const label = 'Trim ' + d.name + ' × ' + items.length
  const parse = (text) => {
    const raw = text
      .replace('−', '-')
      .replace(',', '.')
      .replace(octave ? '×' : d.logPitch ? 'st' : d.unit, '')
      .trim()
    const value = raw ? Number(raw) : NaN
    return octave ? Math.log2(value) : value
  }
  const delta = new Parameter({
    name: label,
    min: -span,
    max: span,
    initial: 0,
    parse,
    format,
    step: d.step || 0,
    centerScale: d.centerScale,
    stops: octave ? d.stops?.map(Math.log2) : d.stops,
    change: () => finish(false)
  })
  const end = delta.end.bind(delta)
  delta.end = (cancel) => {
    end(cancel)
    finish(cancel)
  }
  delta.onValue((_, external) => {
    if (external || (!delta.value && !baseline)) return
    if (!baseline) {
      baseline = items.map((c) => s.val(c.m, c.key))
      s.begin(label)
    }
    items.forEach((c, i) => s.update(c.m, c.key, convert(baseline[i], delta.value)))
    show(label, delta.format())
  })
  return delta
}

function point(s, { path, key, m }, p) {
  const scope = s.scopeFor(m)
  const original = p === s.p ? m : lookup(p, m.id)
  return {
    path,
    kind: m.kind,
    name: m.name,
    start: read(p, original, key, scope),
    inherited: p.local[scope]?.[path] == null
  }
}

function capture(s, items = []) {
  return {
    active: s.active,
    pad: s.pad,
    scope: s.scope,
    points: items.filter(eligible).map((c) => point(s, c, s.p)),
    stops: [],
    ignored: new Set()
  }
}

// One completed edit can move both axes of a plot, or several linked controls.
// Read their starting values from that edit. A second drag keeps the first start.
function learn(s, gesture, before) {
  if (!before || s.pad !== gesture.pad || s.scope !== gesture.scope || s.active !== gesture.active)
    return false
  const count = gesture.points.length
  for (const { id, key, scope } of edits(before, s.p) || []) {
    const path = id + '.' + key
    if (gesture.ignored.has(path) || gesture.points.some((p) => p.path === path)) continue
    const c = control(s, path)
    if (!c || !eligible(c) || scope !== s.scopeFor(c.m)) continue
    const start = point(s, c, before)
    if (start.start !== s.val(c.m, key)) gesture.points.push(start)
  }
  return gesture.points.length > count
}

function toggle(s, gesture, c) {
  const i = gesture.points.findIndex((p) => p.path === c.path)
  if (i >= 0) {
    gesture.points.splice(i, 1)
    for (const stop of gesture.stops) stop.delete(c.path)
    gesture.ignored.add(c.path)
  } else {
    gesture.ignored.delete(c.path)
    gesture.points.push(point(s, c, s.p))
  }
}

function captured(s, point) {
  const c = control(s, point.path)
  if (c && c.m.kind === point.kind && eligible(c)) return c
}

function path(s, gesture) {
  if (s.pad !== gesture.pad || s.scope !== gesture.scope || s.active !== gesture.active)
    throw Error('Return to the original stroke and comparison side')
  const fields = gesture.points.map((saved) => {
    const c = captured(s, saved)
    if (!c) throw Error(saved.name + ' is no longer available')
    return {
      ...c,
      inherited: saved.inherited,
      start: saved.start,
      end: s.val(c.m, c.key)
    }
  })
  return { fields, ...macroPath(fields, gesture.stops) }
}

function mark(s, gesture) {
  const { fields, canMark } = path(s, gesture)
  if (canMark) gesture.stops.push(new Map(fields.map((c) => [c.path, c.end])))
}

function changes(s, gesture, { fields, columns } = path(s, gesture)) {
  const list = []
  fields.forEach((c, i) => {
    const settings = fitPath(c.d, columns[i], title(s.p, c.m, c.key))
    if (settings) list.push({ ...c, ...settings })
  })
  return list
}

function makeMacro(s, gesture, name) {
  const edits = changes(s, gesture)
  if (!edits.length) throw Error('Move at least one of the captured controls')
  const curves = edits.filter((e) => e.line).length
  if (
    s.p.mods.length + 1 + curves > limits.modulators ||
    s.p.links.length + edits.length + curves > limits.routes
  )
    throw Error('No room for those assignments')
  return s.edit('Create ' + name, (p) => {
    const macro = addMod(p, 'macro', name, { value: 100 })
    for (const { m, key, d, path, base, amount, scale, owner, inherited, line } of edits) {
      const scope = s.scopeFor(m)
      if (scope) {
        const data = (p.local[scope] ||= {})
        if (inherited && base === m[key]) delete data[path]
        else data[path] = base
      } else m[key] = base
      const link = s.localize(route(p, macro, m, key, amount, '', { scale }), owner?.pad)
      if (line) {
        const shape = processResponse(p, link)
        shape.name = unique(p.mods, d.name)
        shape.line.held = line
      }
      // a shared edit never moved a stroke with its own base. preserve
      // that same exception at both ends of the new macro.
      if (!scope && owner?.pad) {
        for (const stroke of ['A', 'B']) {
          const local = p.local[owner.pad + stroke]
          if (local?.[path] != null) local[address(link, 'on')] = 0
        }
      }
    }
    return macro
  })
}

function store(s, name, paths) {
  const fields = collect(s, paths).map((c) => c.path)
  if (!fields.length) throw Error('Keep a control first')
  if (s.p.views?.length >= limits.views || fields.length > limits.viewFields)
    throw Error('View is too large')
  return s.edit('Store strip', (p) => {
    const views = (p.views ||= [])
    const view = { name: unique(views, name), pad: s.pad, fields }
    views.push(view)
    return view
  })
}

export const strip = {
  control,
  macroTargets,
  collect,
  eligible,
  matching,
  trim,
  capture,
  learn,
  toggle,
  captured,
  path,
  mark,
  changes,
  makeMacro,
  store
}
