;(function (M, U) {
  'use strict'
  const { say } = U
  const views = M.recall.layouts
  const slots = new Map()
  const last = { ...M.defaultPresets }
  let current,
    imported = 0

  function setup(key, { patch: p, other, second, key: pitch }, side) {
    const home = second ? 1 : 0
    const notify = (type, change) => {
      if (s === U.s) U.notify(type, change)
    }
    const s = new M.Session(p, notify, other, side ?? home)
    const preset = M.library.get(key) ?? {}
    if (s.kit && s.p.pads.some((d) => d.id === preset.pad)) s.pad = preset.pad

    return { key, s, home, v: view(s, preset, pitch) }
  }

  function view(s, preset, pitch) {
    const b = s.recentPart
    const first =
      pitch != null ? M.clamp(Math.floor(pitch / 12) * 12, 12, 72) : (preset.first ?? 48)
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

  function reframe({ from, to }) {
    // the history entry can outlive this view. retain control identities
    // without keeping old panels, bindings or listeners alive.
    from.view = M.recall.capture(from, U.v, U.layout)
    const { aux, note, first, rangeVel, fold } = U.v
    const next = view(U.s, { first, velocity: rangeVel })
    next.note = note
    next.fold = fold
    if (M.recall.panels(U.s).includes(aux)) next.aux = aux
    if (to?.view) M.recall.apply(U.s, next, to.view)
    current.v = U.v = next
    U.hover = null
  }

  function navigate() {
    const { key, s, home } = current
    U.host.navigation.replace(key, U.layout, s.active === home ? undefined : s.active)
  }
  function load(key, document, side) {
    if (current?.key === key && !document) return
    const device =
      document?.patch.device ?? slots.get(key)?.s.p.device ?? M.library.get(key)?.device
    if (U.host.device && U.host.device !== device) throw Error('Open in KNF ' + device)
    if (current) {
      U.endAudition()
      for (const dialog of U.$$('dialog[open]')) dialog.close()
      U.peek(false)
      U.listen('')
    }
    U.hover = null
    if (!document && !slots.has(key)) document = M.library.get(key).open()
    if (document) slots.set(key, setup(key, document, side))
    current = slots.get(key)
    U.s = current.s
    U.v = current.v
    U.s.monitor = ''
    if (document?.view) U.layout = M.recall.apply(U.s, U.v, document.view) || U.layout
    last[U.s.p.device] = key
    U.clearKeys()
    U.draw()
    U.audio.program(U.s.p, U.s.solo, { restart: true })
    if (document?.view) U.reveal(U.v.focus)
    navigate()
  }
  function playAs(d) {
    const { s, v } = U
    try {
      const key = 'draft-' + ++imported
      if (s.kit) {
        const a = M.translate.asVoice(s.p, d.id, false)
        const b = M.translate.asVoice(s.p, d.id, true)
        const second = d.id === s.pad && s.scope === 'B'
        load(key, { patch: a.patch, other: b.patch, key: d.note, second })
        say(
          'A · ' +
            d.main +
            '     B · ' +
            d.alt +
            '     Root · ' +
            U.midi(d.note) +
            (a.limited || b.limited ? '     Pad trim limited' : '')
        )
      } else {
        const p = M.translate.asDrum(s.p, v.note)
        load(key, { patch: p })
        say('Drum · ' + U.midi(v.note) + '     Hit and Alt start together')
      }
    } catch (e) {
      say(e.message)
    }
  }
  function retitled(s) {
    return s && s.p.name !== s.initial[s.active].name
  }
  function presets() {
    const factory = [...M.library.values()]
      .filter((x) => !U.host.device || x.device === U.host.device)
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
    const device = U.s.p.device
    for (const entry of M.library.values()) {
      if (entry.device === device) entries.set(entry.key, entry)
    }
    for (const { key, s } of slots.values()) {
      if (s.p.device !== device) continue
      // keep the factory sound reachable after replacing one of its sides.
      const id = entries.has(key) && retitled(s) ? 'open-' + key : key
      entries.set(id, {
        key: id,
        title: s.p.name,
        current: s === U.s,
        category: s === U.s ? 'Current' : 'Open',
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
    const i = items.findIndex((t) => t.key === current.key)
    load(items[(i + k + items.length) % items.length].key)
  }

  async function save(both = false) {
    const { s, v } = U
    try {
      const data = both
        ? M.media.comparison(s, M.recall.capture(s, v, U.layout))
        : M.media.pack(s.p)
      await U.host.files.save(data, s.p.name + (both ? ' AB' : ''))
    } catch (error) {
      say('Could not save · ' + error.message)
    }
  }

  async function openFile() {
    try {
      const file = await U.host.files.open()
      if (!file) return
      const data = M.media.open(file)
      load('file-' + ++imported, data)
      say(U.s.p.name + (data.other ? ' · A + B opened' : ' opened'))
    } catch (error) {
      say('Could not open · ' + error.message)
    }
  }
  function drafts() {
    return [...slots.values()]
      .filter((o) => !M.library.has(o.key))
      .map((o) => ({
        name: (o.key.startsWith('draft') ? 'Draft' : 'Saved') + ' · ' + o.s.p.name,
        key: o.key
      }))
  }

  function go(slug = '', view = '', side) {
    const key = [...M.library.keys()].find((name) => name.toLowerCase() === slug) || slug
    const layout = views.find((n) => n.toLowerCase() === view)
    if (layout) U.layout = layout
    const slot = slots.get(key)
    if (!slot) return load(M.library.has(key) ? key : M.defaultPresets.Voice, undefined, side)

    const target = side ?? slot.home
    // select before loading so the host only receives the requested sound.
    if (current === slot && slot.s.active === target) return U.draw()
    slot.s.compare(target)
    if (current !== slot) load(key)
  }

  Object.assign(U, {
    load,
    navigate,
    playAs,
    documents: {
      go,
      presets,
      sources,
      reframe,
      cycle,
      save,
      openFile,
      select: (name) => load(last[name])
    }
  })
})(KNF.Instruments, KNF.Instruments.UI)
