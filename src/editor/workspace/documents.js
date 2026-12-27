import { defaultPresets, library } from '../model/library.js'
import { clamp } from '../model/patch.js'
import { Session } from '../model/session.js'
import { recall } from './recall.js'

const views = recall.layouts

function view(s, preset, pitch) {
  const b = s.recentPart
  const first = pitch != null ? clamp(Math.floor(pitch / 12) * 12, 12, 72) : (preset.first ?? 48)
  const aux = preset.dock ?? (s.p.mods.length ? 'Motion' : s.kit ? 'Kit' : 'Keys')
  const v = {
    part: b.id,
    focus: s.editorFor(b),
    kept: [],
    slots: [],
    frames: {},
    collapsed: new Set(),
    detail: new Set(),
    zoom: preset.zoom ?? (s.kit ? 500 : 1000),
    hold: preset.hold ?? (s.kit ? 250 : 500),
    showMod: true,
    aux,
    fold: false,
    follow: {},
    note: pitch ?? first,
    first,
    rangeKey: !s.kit && s.group.some((part) => part.keyLow > 0 || part.keyHigh < 127),
    rangeVel: preset.velocity ?? 96,
    scroll: Object.fromEntries(views.map((name) => [name, 0]))
  }
  return v
}

export function createDocuments(editor, { change, leave, draw, reveal }) {
  const slots = new Map()
  const last = {}

  function setup(key, { patch: p, other, second, key: pitch }, side) {
    const home = second ? 1 : 0
    const notify = (type, detail) => {
      if (s === editor.session) change(type, detail)
    }
    const s = new Session(p, notify, other, side ?? home)
    const preset = library.get(key) ?? {}
    if (s.kit && s.p.pads.some((d) => d.id === preset.pad)) s.pad = preset.pad

    return { key, s, home, v: view(s, preset, pitch) }
  }

  function reframe({ from, to }) {
    // the history entry can outlive this view. retain control identities
    // without keeping old panels, bindings or listeners alive.
    from.view = recall.capture(from, editor.view, editor.layout)
    const { aux, note, first, rangeVel, fold } = editor.view
    const next = view(editor.session, { first, velocity: rangeVel })
    next.note = note
    next.fold = fold
    if (recall.panels(editor.session).includes(aux)) next.aux = aux
    if (to?.view) recall.apply(editor.session, next, to.view)
    editor.current.v = next
    editor.hover = null
  }

  function navigate() {
    const { key, s, home } = editor.current
    editor.host.navigation.replace(key, editor.layout, s.active === home ? undefined : s.active)
  }

  function load(key, document, side) {
    if (editor.current?.key === key && !document) return
    const device = document?.patch.device ?? slots.get(key)?.s.p.device ?? library.get(key)?.device
    if (editor.host.device && editor.host.device !== device) throw Error('Open in KNF ' + device)
    if (editor.current) leave()
    editor.hover = null
    if (!document && !slots.has(key)) document = library.get(key).open()
    if (document) slots.set(key, setup(key, document, side))
    editor.current = slots.get(key)
    editor.session.monitor = ''
    if (document?.view)
      editor.layout = recall.apply(editor.session, editor.view, document.view) || editor.layout
    last[editor.session.p.device] = key
    draw()
    editor.audio.program(editor.session.p, editor.session.solo, { restart: true })
    if (document?.view) reveal(editor.view.focus)
    navigate()
  }

  function retitled(s) {
    return s && s.p.name !== s.initial[s.active].name
  }

  function presets() {
    const factory = [...library.values()]
      .filter((x) => !editor.host.device || x.device === editor.host.device)
      .map(({ title, category, key }) => {
        const s = slots.get(key)?.s
        return { name: title + ' · ' + (retitled(s) ? s.p.name : category), key }
      })
    return [...factory, ...drafts()]
  }

  // an open sound supplies its edits and its active side. browsing a factory
  // patch here should never open it in place of the destination.
  function sources() {
    const entries = new Map()
    const device = editor.session.p.device
    for (const entry of library.values()) {
      if (entry.device === device) entries.set(entry.key, entry)
    }
    for (const { key, s } of slots.values()) {
      if (s.p.device !== device) continue
      // keep the factory sound reachable after replacing one of its sides.
      const id = entries.has(key) && retitled(s) ? 'open-' + key : key
      entries.set(id, {
        key: id,
        title: s.p.name,
        current: s === editor.session,
        category: s === editor.session ? 'Current' : 'Open',
        open() {
          const [a, b] = s.bank
          const hasB = s.active || s.initial[0] !== s.initial[1] || a.past.length || b.past.length
          return { patch: a.p, other: hasB ? b.p : null, second: !!s.active }
        }
      })
    }
    return [...entries.values()]
  }

  function cycle(k) {
    const items = presets()
    const i = items.findIndex((t) => t.key === editor.current.key)
    load(items[(i + k + items.length) % items.length].key)
  }

  function drafts() {
    return [...slots.values()]
      .filter((o) => !library.has(o.key))
      .map((o) => ({
        name: (o.key.startsWith('draft') ? 'Draft' : 'Saved') + ' · ' + o.s.p.name,
        key: o.key
      }))
  }

  function go(slug = '', view = '', side) {
    const key = [...library.keys()].find((name) => name.toLowerCase() === slug) || slug
    const layout = views.find((n) => n.toLowerCase() === view)
    if (layout) editor.layout = layout
    const slot = slots.get(key)
    if (!slot) return load(library.has(key) ? key : defaultPresets.Voice, undefined, side)

    const target = side ?? slot.home
    // select before loading so the host only receives the requested sound.
    if (editor.current === slot && slot.s.active === target) return draw()
    slot.s.compare(target)
    if (editor.current !== slot) load(key)
  }

  return {
    go,
    load,
    navigate,
    presets,
    sources,
    reframe,
    cycle,
    select: (name) => load(last[name] ?? defaultPresets[name])
  }
}
