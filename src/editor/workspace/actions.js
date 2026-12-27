;(function (K, M, U) {
  'use strict'
  const { cmd, menu, get, part, say, ask, refresh } = U
  function openPart(b) {
    // A part already has a lane in Time. An explicit module jump may
    // leave the timeline, but a click on the surrounding row stays here.
    const { s, v, layout } = U
    if (b && layout === 'Time' && !v.bankId && !v.together) {
      U.toggleMap(false)
      v.focus = s.editorFor(b)
      U.selected()
      U.reveal(v.focus)
    } else open(s.editorFor(b))
  }
  function open(id, detail = false) {
    U.toggleMap(false)
    const m = get(id)
    if (!m) return
    const s = U.s,
      v = U.v,
      b = part(id)
    if (m.kind === 'macro' || m.kind === 'input') {
      U.follow({ from: id })
      return
    }
    if (m.kind === 'repeat') {
      v.rule = id
      U.setDock('Repeat')
      return
    }
    if (M.modulators.includes(m.kind)) {
      v.aux = 'Motion'
      v.firstMod = id
      v.fold = false
      U.lower()
      U.reveal(id)
      return
    }
    if (b && s.pad !== b.pad) U.selectPad(b.pad, '')
    if (v.bankId) {
      if (m.kind === 'bank' && !detail) return U.openBank(m)
      v.bankId = null
    }
    if (v.together) {
      if (v.together.ids.includes(id)) {
        v.focus = id
        v.part = b?.id || 'bus'
        if (!U.$('.together')) U.workspace()
        U.selected()
        U.reveal(id)
        return
      }
      v.together = null
    }
    v.focus = id
    v.part = b?.id || 'bus'
    const here = U.$('#editors [data-module="' + id + '"]')
    if (here?.getClientRects().length && (!detail || v.detail.has(id) || U.layout === 'Desk')) {
      if (U.layout === 'Desk') U.context()
      U.selected()
      U.reveal(id)
      return
    }
    v.collapsed.delete(v.part)
    if (U.layout === 'Time' && m.kind !== 'amp') U.setView('Desk')
    if (detail) v.detail.add(id)
    U.workspace()
    U.reveal(id)
  }
  function highlight(id) {
    if (id === U.v.focus) return
    U.v.focus = id
    if (!U.v.together && U.layout === 'Desk') U.context()
    U.selected()
    U.revealPart()
  }
  function selectPad(pad, scope = '') {
    U.toggleMap(false)
    const s = U.s,
      v = U.v,
      changed = pad !== s.pad
    s.select(pad, scope)
    if (changed) {
      listen('')
      v.focus = s.editorFor()
      v.together = null
      if (v.bankId) v.bankId = get(v.focus)?.kind === 'bank' ? v.focus : null
      v.kept = []
      v.slots = []
      if (get(v.event)?.pad !== pad) v.event = s.p.seq.events.find((e) => e.pad === pad)?.id
      if (v.aux === 'Routes') v.follow = {}
    }
    U.draw()
    if (changed) U.reveal(v.focus)
  }
  function setSolo(id) {
    const s = U.s
    s.solo = s.solo === id ? '' : id
    U.audio.solo(s.solo)
    listen('')
  }
  // The headphones override the monitor, never the solo underneath it.
  let endTap
  function monitor(id, band = '') {
    const s = U.s
    s.monitor = id
    s.band = id ? band : ''
    U.audio.listen(id, s.band)
    U.monitorLabel()
    refresh()
  }
  function listen(id, band = '') {
    endTap?.()
    monitor(id === U.s.monitor && band === U.s.band ? '' : id, band)
  }
  function pressTap(e, id, band) {
    if (e.button !== 0 || !e.isPrimary) return
    endTap?.()
    const { s } = U,
      old = s.monitor,
      oldBand = s.band,
      button = e.currentTarget
    const chosen = id === old && band === oldBand
    const controller = new AbortController()
    const options = { capture: true, signal: controller.signal }
    endTap = (event) => {
      if (event?.pointerId != null && event.pointerId !== e.pointerId) return
      controller.abort()
      endTap = null
      if (U.s !== s) return
      const click =
        event?.type === 'pointerup' &&
        event.timeStamp - e.timeStamp < 240 &&
        button.contains(document.elementFromPoint(event.clientX, event.clientY))
      if (!click) monitor(old, oldBand)
      else if (chosen) monitor('')
    }
    for (const name of ['pointerup', 'pointercancel'])
      window.addEventListener(name, endTap, options)
    window.addEventListener('blur', endTap, { signal: controller.signal })
    button.addEventListener('lostpointercapture', endTap, options)
    button.setPointerCapture(e.pointerId)
    monitor(id, band)
  }
  function tapName(m, band) {
    if (band === 'high') return 'High harmonics'
    if (band === 'group') return 'Partial group'
    if (m.kind === 'amp') return 'Echo input'
    if (m.kind === 'echo') return 'Echo return'
    return m.name
  }
  function tap(m, band = '') {
    const name = tapName(m, band)
    const el = U.icon(
      'Listen to ' + name + ' alone',
      U.glyph('headphones'),
      (e) => {
        if (e.detail === 0) listen(m.id, band) // keyboard and assistive activation
      },
      'icon monitor'
    )
    el.title += ' · Hold to audition, click to keep'
    el.addEventListener('pointerdown', (e) => pressTap(e, m.id, band))
    el.dataset.tap = m.id
    el.dataset.band = band
    return U.live(el, (n) => U.pressed(n, U.s.monitor === m.id && U.s.band === band))
  }
  function pin(id) {
    const v = U.v
    if (v.kept.includes(id)) v.kept.splice(v.kept.indexOf(id), 1)
    else {
      v.kept.push(id)
      // A pin made in the extra columns stays reachable after narrowing.
      if (U.layout === 'Desk' && !v.slots.includes(id)) v.slots.push(id)
    }
    if (U.layout === 'Desk' && !v.together) U.context()
    U.selected()
  }
  function zoomModule(m) {
    const v = U.v
    if (v.detail.has(m.id)) v.detail.delete(m.id)
    else v.detail.add(m.id)
    v.focus = m.id
    U.workspace()
    U.reveal(m.id)
  }
  function addPart(kind, bundle = null, share = false) {
    const s = U.s
    const b = bundle
      ? s.pasteParts(bundle, share)
      : s.edit('Add part', (p) => s.localize(M.addPart(p, kind, '', s.pad), s.pad))
    open(b.sources[0].id)
  }
  function partMenu() {
    const list = M.synths.map((kind) => cmd(M.labels[kind], () => addPart(kind)))
    if (U.clip?.part) list.unshift(cmd('Paste ' + U.clip.part.name, () => addPart(null, U.clip)))
    list.push(cmd('Borrow parts…', () => U.borrow(false, (data) => addPart(null, data))))
    return scoped(list)
  }
  function scoped(items, local = true) {
    const { s } = U
    if (!s.local) return items
    const suffix = local
      ? ' · ' + (s.scope === 'A' ? s.padData.main : s.padData.alt)
      : ' · both strokes'
    return items.map((item) => ({ ...item, name: item.name + suffix }))
  }
  function doCopy(b) {
    U.clip = M.collect(U.s.p, b)
    say(b.name + ' copied · paste it from + Part')
  }
  function removePart(b) {
    if (U.s.group.length <= 1) return
    U.s.edit('Remove ' + b.name, (p) => M.remove(p, b))
  }
  function rename(m) {
    ask('Name', m.name, (name) =>
      U.s.edit('Rename', (p) => {
        const b = part(m.id)
        const siblings = m.kind === 'part' ? p.parts : b ? M.constituents(b) : p.mods
        m.name = M.unique(
          siblings.filter((x) => x !== m),
          name
        )
      })
    )
  }
  function move(a, m, by) {
    const i = a.indexOf(m),
      j = i + by
    if (i < 0 || j < 0 || j >= a.length) return
    U.s.edit('Move ' + m.name, () => {
      a.splice(i, 1)
      a.splice(j, 0, m)
    })
    if (m.kind !== 'part') open(m.id)
  }
  function changeOrder(a, m) {
    const i = a.indexOf(m),
      items = []
    if (i > 0) items.push(cmd('Move earlier', () => move(a, m, -1)))
    if (i < a.length - 1) items.push(cmd('Move later', () => move(a, m, 1)))
    return items
  }
  function partActions(b) {
    return [
      cmd('Rename', () => rename(b)),
      cmd(b.rule ? 'Edit ' + get(b.rule).name : 'Repeat ' + b.name, () =>
        b.rule ? open(b.rule) : addMod('repeat', null, b)
      ),
      cmd('Copy part', () => doCopy(b)),
      cmd('Duplicate · independent', () => addPart(null, M.collect(U.s.p, b, true))),
      cmd('Duplicate · share modulation', () => addPart(null, M.collect(U.s.p, b, true), true)),
      ...(!U.s.kit ? changeOrder(U.s.p.parts, b) : []),
      ...(U.s.group.length > 1 ? [cmd('Remove part', () => removePart(b))] : [])
    ]
  }
  function addSource(b, kind, target, mode = 0) {
    const a = U.s.edit('Add source', (p) =>
      U.s.localize(
        M.addSource(
          p,
          b,
          kind,
          target
            ? { link: mode, ratio: mode === 2 ? 0.5 : 2, shape: 0, depth: mode === 2 ? 100 : 24 }
            : {},
          target
        ),
        b.pad
      )
    )
    open(a.id, true)
  }
  function addInsert(b, kind) {
    const m = U.s.edit('Add ' + M.labels[kind], (p) => U.s.localize(M.insert(p, b, kind), b?.pad))
    open(m.id)
  }
  const addFx = (b) => {
    const items = M.effects.map((k) => cmd(M.labels[k], () => addInsert(b, k)))
    return b ? scoped(items) : items
  }
  function addSound(b) {
    return scoped([
      ...M.synths.map((k) => cmd(M.labels[k] + ' · mix in', () => addSource(b, k))),
      ...b.sources
        .filter(M.canDrive)
        .flatMap((m) =>
          ['PM', 'FM', 'Sync', 'Ring'].map((t, i) =>
            cmd(t + ' → ' + m.name, () => addSource(b, 'osc', m, i))
          )
        )
    ])
  }
  function feed(m) {
    const b = part(m.id)
    const list = []
    if (m.to)
      list.push(
        cmd('Mix only', () =>
          U.s.edit('Disconnect oscillator', () => {
            m.to = ''
            if (!m.level) m.level = 65
          })
        )
      )
    for (const t of b.sources.filter((t) => M.canFeed(b, m, t))) {
      for (const [i, name] of M.defs.osc.link.options.entries()) {
        list.push(
          cmd(name + ' → ' + t.name, () =>
            U.s.edit('Connect oscillator', () => {
              m.to = t.id
              m.link = i
              if (i === 2) m.depth = 100
              else if (!m.depth) m.depth = 25
            })
          )
        )
      }
    }
    return scoped(list, false)
  }
  function switchType(m, type) {
    if (m.kind === type) return
    U.s.swapModule(m, type)
    const n = Object.values(m.variants || {}).reduce((a, x) => a + (x.parked || []).length, 0)
    if (n)
      say(n + ' incompatible ' + (n === 1 ? 'route' : 'routes') + ' kept with the previous engine')
  }
  function branch(m, split) {
    const b = part(m.id),
      s = U.s,
      phases = {}
    try {
      if (s.monitor) listen('')
      const id = s.edit(
        split ? 'Split harmonics' : 'Separate part',
        (p) => {
          if (split) return M.branch.split(p, b, m, phases).id
          M.branch.separate(p, b, m)
          return m.id
        },
        { phases }
      )
      open(id, true)
      if (!split && s.solo === b.id) setSolo(b.id)
    } catch (e) {
      say(e.message)
    }
  }
  function moduleActions(m) {
    const s = U.s,
      b = part(m.id),
      ms = b?.sources
    const list = [cmd('Rename', () => rename(m)), cmd('Listen · ' + tapName(m), () => listen(m.id))]
    if (m.kind === 'wave') list.push(cmd('Listen · high harmonics', () => listen(m.id, 'high')))
    if (m.kind === 'bank')
      list.push(
        cmd('Edit partials', () => U.openBank(m)),
        cmd('Listen · partial group', () => listen(m.id, 'group'))
      )
    if (M.synths.includes(m.kind)) {
      const options = M.branch.available(s.p, b, m)
      if (options.split) list.push(cmd('Split highs into a new source', () => branch(m, true)))
      if (options.move) {
        const caution = options.nonlinear.length
          ? ' · separate ' + options.nonlinear.join(', ')
          : ''
        list.push(cmd('Give ' + m.name + ' its own part' + caution, () => branch(m, false)))
      }
      if (M.canDrive(m))
        list.push(
          ...['Phase mod', 'Linear FM', 'Sync', 'Ring mod'].map((name, i) =>
            cmd('Add ' + name + ' input', () => addSource(b, 'osc', m, i))
          )
        )
      list.push(...changeOrder(ms, m))
    }
    if (M.effects.includes(m.kind)) {
      list.push(...changeOrder(b?.fx || s.p.bus, m))
      const target = b ? null : s.recentPart
      list.push(
        cmd(b ? 'Move to shared output' : 'Move to ' + target.name, () => {
          s.edit('Move insert', (p) => {
            const group = b?.fx || p.bus
            group.splice(group.indexOf(m), 1)
            ;(target?.fx || p.bus).push(m)
            M.clean(p)
          })
          open(m.id)
        })
      )
    }
    if (b) list.push(cmd('Copy ' + b.name + ' part', () => doCopy(b)))
    if (!['echo', 'amp'].includes(m.kind) && (!ms?.includes(m) || ms.length > 1))
      list.push(cmd('Remove ' + m.name, () => s.edit('Remove ' + m.name, (p) => M.remove(p, m))))
    return list
  }
  function selectStroke(scope) {
    selectPad(U.s.pad, scope)
  }
  function addMod(kind, old = null, target) {
    const s = U.s,
      v = U.v
    v.aux = 'Motion'
    v.fold = false
    const mod = s.edit('Add modulation', (p) => {
      const m = M.addMod(p, kind, old?.name)
      if (old) {
        for (const k of M.fields[kind]) m[k] = old[k]
        const key = M.shapes[kind]?.key
        if (key) m[key] = M.copy(old[key])
      }
      if (kind === 'repeat') {
        const part = target || (!old && s.recentPart)
        if (part && !part.rule) M.repeat.assign(part, m)
      }
      return m
    })
    if (kind === 'macro') U.follow({ from: mod.id })
    else open(mod.id)
    return mod
  }
  function modMenu() {
    const items = M.modulators.map((kind) => cmd(M.labels[kind], () => addMod(kind)))
    if (U.savedMod)
      items.unshift(cmd('Paste ' + U.savedMod.name, () => addMod(U.savedMod.kind, U.savedMod)))
    return items
  }
  function assignMacro(anchor, m) {
    const p = U.s.p
    const slots = p.automation || []
    const options = [cmd('Unassigned', () => apply(0))]
    let selected = 0
    function apply(number) {
      U.s.edit('Assign host macro', (patch) => M.publish(patch, m, number))
    }
    for (let i = 1; i <= M.limits.macroSlots; i++) {
      const owner = slots[i - 1]
      if (owner && owner !== m.id) continue
      if (owner) selected = options.length
      options.push(cmd('Macro ' + i, () => apply(i)))
    }
    K.openMenu(anchor, 'Host automation', options, selected, (i) => options[i].action())
  }
  function modActions(m) {
    return [
      cmd('Assignments', () => U.follow({ from: m.id })),
      ...(m.kind === 'macro' ? [cmd('Host automation…', (anchor) => assignMacro(anchor, m))] : []),
      cmd('Rename', () => rename(m)),
      cmd('Copy ' + m.name, () => {
        U.savedMod = M.copy(m)
        say(m.name + ' copied · paste from + Mod')
      }),
      cmd('Duplicate', () => addMod(m.kind, m)),
      ...changeOrder(U.s.p.mods, m),
      cmd('Remove ' + m.name + ' and routes', () =>
        U.s.edit('Remove ' + m.name, (p) => M.remove(p, m))
      )
    ]
  }
  function frame(m) {
    return U.v.frames[m.id] || 0
  }
  Object.assign(U, {
    open,
    openPart,
    highlight,
    selectPad,
    setSolo,
    listen,
    tap,
    tapName,
    pin,
    zoomModule,
    addPart,
    partMenu,
    partActions,
    addInsert,
    addFx,
    addSound,
    addSource,
    feed,
    switchType,
    moduleActions,
    selectStroke,
    addMod,
    modMenu,
    modActions,
    rename,
    frame,
    scoped,
    branch
  })
})(KNF, KNF.Instruments, KNF.Instruments.UI)
