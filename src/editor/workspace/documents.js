import { collection } from '../library/collection.js'
import { defaultPresets, library } from '../model/library.js'
import { media } from '../model/material.js'
import { clamp } from '../model/patch.js'
import { ranges } from '../model/ranges.js'
import { StrokeFocus } from '../model/stroke_compare.js'
import { Session } from '../model/session.js'
import { Desk } from './desk/positions.js'
import { recall } from './recall.js'

const views = recall.layouts

function view(s, preset, pitch) {
  const b = s.recentPart
  const first = pitch != null ? clamp(Math.floor(pitch / 12) * 12, 12, 72) : (preset.first ?? 48)
  const aux = preset.dock ?? (s.p.mods.length ? 'Motion' : s.kit ? 'Kit' : 'Keys')
  const v = {
    part: b.id,
    focus: s.editorFor(b),
    desk: new Desk(),
    frames: {},
    collapsed: new Set(),
    pages: new Map(),
    strokeFocus: new StrokeFocus(),
    bandPorts: new Set(),
    stepUnits: new Map(),
    zoom: preset.zoom ?? (s.kit ? 500 : 1000),
    hold: preset.hold ?? (s.kit ? 250 : 500),
    showMod: true,
    aux,
    fold: false,
    follow: {},
    note: pitch ?? first,
    first,
    padFirst: 0,
    rangeKey: !s.kit && s.group.some(ranges.pitched),
    rangeVel: preset.velocity ?? 96,
    scroll: Object.fromEntries(views.map((name) => [name, 0]))
  }
  return v
}

export function createDocuments(editor, { change, leave, draw, reveal }) {
  const slots = new Map()
  const last = {}
  let serial = 0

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
    const { aux, note, first, rangeVel, fold, raised } = editor.view
    const next = view(editor.session, { first, velocity: rangeVel })
    next.note = note
    next.fold = fold
    next.raised = raised
    if (recall.panels(editor.session).includes(aux)) next.aux = aux
    if (to?.view) recall.apply(editor.session, next, to.view)
    editor.current.v = next
    editor.hover = null
  }

  function navigate() {
    const { key, s, home } = editor.current
    editor.host.navigation.replace(key, editor.layout, s.active === home ? undefined : s.active)
  }

  function checkDevice(device) {
    if (editor.host.device && editor.host.device !== device) throw Error('Open in KNF ' + device)
  }

  function load(key, document, side, layout) {
    if (editor.current?.key === key && !document) return
    const device = document?.patch.device ?? slots.get(key)?.s.p.device ?? library.get(key)?.device
    checkDevice(device)
    if (!document && !slots.has(key)) document = library.get(key).open()
    const next = document ? setup(key, document, side) : slots.get(key)

    if (editor.current) leave()
    editor.hover = null
    if (document) {
      // preset and host loads reuse a key. keep the previous edit in
      // Session even if the player has since moved to another sound.
      const edit = slots.get(key)
      if (edit?.s.hasHistory) {
        edit.key = 'draft-' + ++serial
        slots.set(edit.key, edit)
      }
      slots.set(key, next)
    }
    editor.current = next
    editor.session.setMonitor()
    const saved = document?.view && recall.apply(editor.session, editor.view, document.view)
    editor.layout = layout || saved || editor.layout
    last[editor.session.p.device] = key
    draw()
    editor.audio.program(editor.session.p, editor.session.solo, { restart: true })
    if (document?.view) reveal(editor.view.focus, editor.layout === 'Ranges')
    navigate()
  }

  function sources(device = editor.session.p.device) {
    return collection(slots, editor.session, device)
  }

  function create(document, source = 'draft') {
    load(source + '-' + ++serial, document)
  }

  function openFile(file) {
    if (editor.host.device) checkDevice(media.inspect(file).patch.device)
    const sound = media.open(file)
    create(sound, 'file')
  }

  function activate(entry, side) {
    checkDevice(entry.device)
    if (entry.slot) {
      const slot = slots.get(entry.slot)
      if (side != null) slot.s.compare(side)
      if (slot !== editor.current) load(slot.key)
      return
    }

    load(entry.key, entry.open(), side)
  }

  function cycle(k) {
    const items = sources().filter((entry) => entry.slot || !slots.has(entry.key))
    const i = items.findIndex((t) => t.current)
    activate(items[(i + k + items.length) % items.length])
  }

  function go(slug = '', view = '', side) {
    const key = [...library.keys()].find((name) => name.toLowerCase() === slug) || slug
    const layout = views.find((n) => n.toLowerCase() === view)
    const slot = slots.get(key)
    if (!slot) return load(library.has(key) ? key : defaultPresets.Voice, undefined, side, layout)

    if (layout) editor.layout = layout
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
    activate,
    create,
    openFile,
    sources,
    reframe,
    cycle,
    select: (name) => load(last[name] ?? defaultPresets[name])
  }
}
