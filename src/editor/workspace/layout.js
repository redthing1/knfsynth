;(function (K, M, U) {
  'use strict'
  const {
    div,
    span,
    row,
    head,
    panel,
    icon,
    short,
    pressed,
    cmd,
    menu,
    get,
    part,
    val,
    param,
    live,
    knob,
    number,
    fader,
    choice,
    power,
    $,
    $$
  } = U
  const padMark = (b, id) => {
    b.dataset.pad = id
    return b
  }
  function solo(b) {
    const key = short('Solo ' + b.name, 'S', () => U.setSolo(b.id), 'solo')
    key.dataset.solo = b.id
    return live(key, (n) => pressed(n, U.s.solo === b.id))
  }
  function devices(b) {
    if (!b) return [...U.s.p.bus, U.s.p.echo, U.s.p.main]
    return M.constituents(b)
  }
  function shortcut(m, b) {
    const route = m.to ? get(m.to) : null
    const name = m.name === 'Oscillator' ? 'Osc' : m.name === 'Pulse train' ? 'Pulse' : m.name
    const key = short(
      (b?.name || 'Output') + ' · ' + m.name,
      name,
      () => U.open(m.id),
      'node-button'
    )
    key.dataset.jump = m.id
    if (route) key.title += ' → ' + route.name
    return key
  }
  function flow(b) {
    const lane = div('quick-flow')
    const inputs = b.sources.filter((m) => m.to)
    for (const m of inputs) {
      const to = get(m.to)
      const arrow = live(span('audio-link'), (n) => {
        n.textContent = U.ioNames[val(m, 'link')] + ' →'
        n.title = m.name + ' → ' + to.name + ' · ' + M.defs.osc.link.options[val(m, 'link')]
      })
      const direct = live(span('direct', '+'), (n) => {
        const on = val(m, 'level') > 0 || M.incoming(U.s.p, m.id, 'level').length
        n.style.opacity = on ? 1 : 0
        n.title = on ? 'Also mixed directly' : ''
      })
      lane.append(row('audio-edge', shortcut(m, b), arrow, shortcut(to, b), direct))
    }
    const chain = div('quick-flow dry-flow')
    for (const m of devices(b)) {
      if (m.to) continue
      if (chain.childNodes.length)
        chain.append(span('connector', b.sources.includes(m) ? '+' : '›'))
      chain.append(shortcut(m, b))
    }
    lane.append(chain)
    return lane
  }
  function partTarget(lane, b) {
    lane.dataset.part = b?.id || 'bus'
    lane.addEventListener('click', (event) => {
      if (event.defaultPrevented || event.target.closest('button,input,.setting,[data-control]'))
        return
      U.openPart(b)
    })
    return lane
  }
  function groupCard(b) {
    const s = U.s
    const name = short('Edit ' + b.name, b.name, () => U.openPart(b), 'flat part-name')
    name.addEventListener('dblclick', () => U.rename(b))
    const h = row(
      'part-top',
      power(b),
      name,
      K.gap(),
      b.rule && U.ruleButton(b),
      solo(b),
      menu(b.name + ' options', () => U.partActions(b), '', 'plain')
    )
    const lane = partTarget(panel('map-entry', h), b)
    const gain = row(
      'part-fader',
      fader(b.amp, 'level', { horizontal: true, length: 116 }),
      number(b.amp, 'level')
    )
    lane.append(flow(b), gain)
    live(lane, (n) =>
      n.classList.toggle(
        'muted',
        !val(b, 'on') || (!!s.solo && s.solo !== b.id && s.solo !== b.pad)
      )
    )
    return lane
  }
  function padList() {
    const s = U.s
    const list = div('pads')
    s.p.pads.forEach((d, i) => {
      const b = short('Edit ' + d.name, d.name, () => U.selectPad(d.id, ''), 'pad-select')
      b.tabIndex = 0
      pressed(b, s.pad === d.id)
      const tap = icon('Strike ' + d.name, 'right', (e) => U.strike(d, e.shiftKey), 'key pad-hit')
      list.append(padMark(row('pad', tap, b), d.id))
    })
    return panel(
      'pad-bank inset',
      head(
        'group-label',
        'Kit',
        K.gap(),
        solo(s.padData),
        menu('Add a drum pad', U.newPad, '+ Pad')
      ),
      list
    )
  }
  function sidebar() {
    const s = U.s,
      v = U.v
    const main = $('#map')
    const padTop = $('.pads', main)?.scrollTop || 0
    const old = $('.map-parts', main)?.scrollTop || 0
    const region = div('map-parts', s.group.map(groupCard))
    const bar = head(
      'group-label',
      s.kit ? s.padData.name : 'Parts',
      s.kit && menu('Pad settings', () => U.padActions(s.padData), '', 'plain'),
      K.gap(),
      menu('Add parallel part', U.partMenu, '+ Part', 'key')
    )
    const sums = div('quick-flow')
    if (s.p.bus.length) {
      const dry = row('audio-edge', span('audio-link', 'Dry'))
      for (const m of s.p.bus) dry.append(shortcut(m))
      sums.append(dry)
    }
    sums.append(
      span('audio-link', 'Return'),
      shortcut(s.p.echo),
      span('connector', '›'),
      shortcut(s.p.main)
    )
    const bus = partTarget(
      panel(
        'map-return',
        row(
          'part-top',
          short('Edit shared output', 'Shared', () => U.openPart(null), 'flat part-name'),
          K.gap(),
          menu('Add shared insert', () => U.addFx(null), '+ FX', 'key')
        ),
        sums
      ),
      null
    )
    main.replaceChildren(...(s.kit ? [padList()] : []), bar, region, bus, U.resizeRail())
    region.scrollTop = old
    if (s.kit) {
      $('.pads', main).scrollTop = padTop
      into($('.pad[data-pad="' + s.pad + '"]'), $('.pads'))
    }
  }
  function toggleMap(value) {
    const work = $('#work')
    const open = value ?? !work.classList.contains('show-map')
    work.classList.toggle('show-map', open)
    U.pressed($('#show-map'), open)
    if (open) {
      revealPart()
      if (U.s.kit) into($('.pad[data-pad="' + U.s.pad + '"]'), $('.pads'))
    }
  }
  function addButtons(b) {
    const actions = row('builders')
    if (b) actions.append(menu('Add source to ' + b.name, () => U.addSound(b), '+ Source', 'key'))
    actions.append(
      menu('Insert into ' + (b?.name || 'shared output'), () => U.addFx(b), '+ FX', 'key')
    )
    return actions
  }
  function rackRow(b) {
    const id = b?.id || 'bus',
      v = U.v,
      folded = v.collapsed.has(id),
      label = b?.name || 'Shared output'
    const fold = short(
      (folded ? 'Expand ' : 'Fold ') + label,
      label,
      () => {
        if (folded) v.collapsed.delete(id)
        else v.collapsed.add(id)
        U.workspace()
      },
      'flat fold'
    )
    fold.prepend(K.icon(folded ? 'right' : 'down'))
    fold.setAttribute('aria-expanded', !folded)
    const bar = head(
      'rack-bar',
      fold,
      b && solo(b),
      b && U.layout === 'Rack' && U.rangeBadge(b),
      K.gap(),
      addButtons(b)
    )
    if (b) bar.append(menu(label + ' options', () => U.partActions(b), '', 'plain'))
    const block = div('rack-row', bar)
    block.dataset.chain = id
    if (folded) return block
    const modules = devices(b)
    const strip = div('rack-strip')
    for (const m of modules)
      strip.append(m.kind === 'main' ? U.busPanel() : U.modulePanel(m, v.detail.has(m.id)))
    block.append(strip)
    return block
  }
  const fullEditor = (m) => (m.kind === 'main' ? U.busPanel() : U.modulePanel(m, true))
  function deskSpace(parent) {
    const w = parent.clientWidth,
      h = parent.clientHeight
    return {
      cols: w < 715 ? 1 : w < 1220 ? 2 : Math.max(3, Math.floor(w / 410)),
      rows: Math.max(2, Math.floor(h / 268))
    }
  }
  function sizeBoard(n, cols, count) {
    n.style.setProperty('--desk-columns', Math.max(1, cols))
    n.style.maxHeight = Math.ceil(count / Math.max(1, cols)) * 390 + 'px'
  }
  function desk() {
    const { v, s } = U
    const hot = get(v.focus),
      owner = part(v.focus)
    const primary = devices(owner)
    const candidates = [...primary, ...devices()].map((m) => m.id)
    const kept = v.kept,
      prev = v.slots
    // Four is the ordinary desk. A larger working set is allowed to grow.
    // Always leave a place for a new selection, even on a very small screen.
    const capacity = Math.max(4, kept.length + 1)
    const slots = Array(capacity).fill(null)
    for (let i = 0; i < capacity; i++) if (kept.includes(prev[i])) slots[i] = prev[i]
    for (const id of kept) if (!slots.includes(id)) slots[slots.indexOf(null)] = id
    const place = (id) => {
      if (slots.includes(id) || !slots.includes(null)) return
      const old = prev.indexOf(id)
      slots[old !== -1 && !slots[old] ? old : slots.indexOf(null)] = id
    }
    if (primary.some((m) => m.id === v.focus) && prev.includes(v.focus)) place(v.focus)
    for (const id of candidates) place(id)
    if (!slots.includes(v.focus)) {
      const free = slots.findLastIndex((x) => !kept.includes(x))
      if (free >= 0) slots[free] = v.focus
    }
    const board = div('board')
    const seat = (id) => board.append(fullEditor(get(id)))
    for (const id of slots) if (id) seat(id)
    // Bigger desks have room for the rest of this path, shared output,
    // and neighbouring paths. Resize only adds or removes these extras.
    const order = [...new Set([...candidates, ...s.group.flatMap(devices).map((m) => m.id)])]
    board.fit = () => {
      const { cols, rows } = deskSpace(board.parentNode)
      const capacity = Math.max(4, cols * rows)
      const keep = new Set([...slots, ...v.kept, v.focus].filter(Boolean))
      const more = (id) => !keep.has(id)
      for (const id of order) if (keep.size < capacity) keep.add(id)
      for (const node of [...board.children])
        if (more(node.dataset.module) && !node.querySelector('[data-active]')) node.remove()
      const have = new Set([...board.children].map((n) => n.dataset.module))
      for (const id of order) if (!more(id) && !have.has(id)) seat(id)
      v.slots = [...board.children].map((n) => n.dataset.module)
      // Use a whole number of rows when just a few slots are populated.
      const count = Math.min(cols, Math.ceil(v.slots.length / 2))
      sizeBoard(board, count, v.slots.length)
    }
    return board
  }
  function scopes() {
    const s = U.s,
      pad = s.padData,
      labels = ['Shared', pad.main, pad.alt]
    const scope = U.segments(
      'Edit stroke',
      labels,
      labels[['', 'A', 'B'].indexOf(s.scope)],
      (_, i) => U.selectStroke(['', 'A', 'B'][i])
    )
    const play = icon(
      'Hear ' + (s.scope === 'B' ? pad.alt : pad.main),
      'right',
      () => U.strike(pad, s.scope === 'B'),
      'key strike'
    )
    let reset = null
    if (s.scope)
      reset = live(
        icon('Restore all shared settings on this stroke', 'links', () =>
          s.edit('Restore shared settings', (p) => delete p.local[s.local])
        ),
        (n) => {
          n.disabled = !Object.keys(s.p.local[s.local] || {}).length
        }
      )
    return row('scopes', span('pad-name', pad.name), scope, play, reset)
  }
  function context() {
    const { s, v, layout } = U
    const region = $('#context')
    region.replaceChildren()
    if (v.bankId) {
      const m = get(v.bankId)
      region.hidden = false
      const name = v.together ? 'Editors' : layout
      region.append(short('Back to ' + name, '‹ ' + name, U.closeBank))
      if (s.kit) region.append(scopes())
      region.append(span('desk-owner', part(m.id).name), power(m), span('bank-name', m.name))
      U.drawingLink(region, m)
      region.append(
        U.tap(m),
        menu(m.name + ' options', () => U.moduleActions(m), '', 'plain')
      )
      return
    }
    if (v.together) {
      region.hidden = false
      U.together.header(region)
      if (s.kit) region.append(scopes())
      return
    }
    if (s.kit) region.append(scopes())
    if (layout === 'Rack' && !s.kit) {
      region.hidden = true
      return
    }
    region.hidden = false
    if (layout === 'Ranges') region.append(K.gap(), U.rangeToolbar())
    if (layout === 'Time') region.append(K.gap(), U.timeToolbar())
    else if (layout === 'Desk') {
      const b = part(v.focus)
      region.append(
        span('desk-owner', b?.name || 'Shared'),
        row(
          'desk-chain',
          devices(b).map((m) => shortcut(m, b))
        ),
        K.gap(),
        addButtons(b)
      )
      if (v.kept.length)
        region.append(
          short('Release all kept editors', 'Unpin', () => {
            v.kept = []
            workspace()
          })
        )
    }
  }
  function visibleEditor(id) {
    const b = part(id)
    return $('#editors').dataset.layout === 'Time' && b && !$('#editors [data-module="' + id + '"]')
      ? b.amp.id
      : id
  }
  function selected() {
    const { v, s } = U
    if (!v) return
    v.part = part(v.focus)?.id || 'bus'
    s.rememberEditor(v.focus)
    const shown = visibleEditor(v.focus)
    for (const n of $$('[data-keep]')) pressed(n, v.kept.includes(n.dataset.keep))
    for (const n of $$('[data-jump]')) {
      pressed(n, n.dataset.jump === v.focus)
      n.classList.toggle('pinned', v.kept.includes(n.dataset.jump))
    }
    for (const n of $$('[data-module]')) n.classList.toggle('current', n.dataset.module === shown)
    for (const n of $$('[data-part]')) {
      const current = n.dataset.part === v.part
      n.classList.toggle('current', current)
      $('.part-name', n).setAttribute('aria-current', current)
    }
    into($('#context [data-jump="' + v.focus + '"]'), $('#context .desk-chain'))
    U.trackSurface()
  }
  function swapEditor(id) {
    const { v, layout } = U
    if (v.bankId || v.together || (layout !== 'Desk' && layout !== 'Rack')) return false
    const card = (key) => $('#editors .module[data-module="' + key + '"]')
    if (!card(id)) return false

    // a different oscillator can change the available FM and sync connections
    // on its neighbours. inserts only change their own controls.
    const m = get(id)
    const b = part(id)
    const affected = b?.sources.includes(m) ? b.sources : [m]
    for (const node of affected) {
      const big = layout === 'Desk' || v.detail.has(node.id)
      card(node.id)?.replaceWith(U.modulePanel(node, big))
    }

    if (b) {
      const lane = $('#map [data-part="' + b.id + '"] .quick-flow')
      lane?.replaceWith(flow(b))
    } else $('#map [data-jump="' + id + '"]')?.replaceWith(shortcut(m))

    U.read()
    if (U.s.monitor === id) U.monitorLabel()
    if (v.aux === 'Routes' || v.aux === 'Pattern') U.lower()
    else U.refreshStrip()
    U.refresh()
    return true
  }
  function workspace() {
    const { s, v, layout } = U
    const editor = $('#editors'),
      old = editor.scrollTop
    const ok = new Set([...s.group.flatMap(M.constituents), ...devices()].map((x) => x.id))
    if (!ok.has(v.focus)) v.focus = s.editorFor()
    v.part = part(v.focus)?.id || 'bus'
    v.kept = v.kept.filter((id) => ok.has(id))
    U.together.refreshGroup(ok)
    if (v.bankId !== v.focus || get(v.focus)?.kind !== 'bank') v.bankId = null
    context()
    if (v.bankId) {
      editor.dataset.layout = 'Partials'
      editor.replaceChildren(U.bankEditor(get(v.bankId)))
      editor.scrollTop = v.scroll.Partials ?? 0
      selected()
      U.refresh()
      return
    }
    if (v.together) {
      editor.dataset.layout = 'Together'
      const board = U.together.board()
      editor.replaceChildren(board)
      board.fit()
      editor.scrollTop = v.scroll.Together ?? 0
      selected()
      U.refresh()
      return
    }
    editor.dataset.layout = layout
    if (layout === 'Rack') editor.replaceChildren(div('rack', s.group.map(rackRow), rackRow(null)))
    if (layout === 'Desk') {
      const board = desk()
      editor.replaceChildren(board)
      board.fit()
    }
    if (layout === 'Ranges') editor.replaceChildren(U.rangeView(rackRow))
    if (layout === 'Time') editor.replaceChildren(U.timeline())
    editor.scrollTop = v.scroll[layout] ?? old
    selected()
    U.refresh()
  }
  function into(n, region) {
    if (!n || !region) return
    const a = n.getBoundingClientRect(),
      b = region.getBoundingClientRect()
    if (a.top < b.top || a.height > b.height) region.scrollTop += a.top - b.top - 2
    else if (a.bottom > b.bottom) region.scrollTop += a.bottom - b.bottom + 2
    if (a.left < b.left || a.width > b.width) region.scrollLeft += a.left - b.left - 2
    else if (a.right > b.right) region.scrollLeft += a.right - b.right + 2
  }
  function revealPart() {
    into($('.map-parts [data-part="' + U.v.part + '"]'), $('.map-parts'))
  }
  function editorRegion(node) {
    const row = node?.closest('.focus-row')
    return row && getComputedStyle(row).overflowY === 'auto' ? row : $('#editors')
  }
  function reveal(id, overview = false) {
    const n = $('[data-module="' + visibleEditor(id) + '"]')
    const region = n?.closest('.motions') || editorRegion(n)
    if (!overview || region !== $('#editors')) into(n, region)
    if (U.layout === 'Ranges') U.showZone(U.v.part)
    if (n && n.closest('#editors') && !U.v.bankId)
      U.v.scroll[$('#editors').dataset.layout] = $('#editors').scrollTop
    if (U.v.together) into($('#context [data-jump="' + id + '"]'), $('#context .desk-chain'))
    revealPart()
    U.trackSurface()
  }
  function setView(view) {
    if (view === U.layout && !U.v.bankId && !U.v.together) return
    if (!U.v.bankId && !U.v.together) U.v.scroll[U.layout] = $('#editors').scrollTop
    U.v.bankId = null
    U.v.together = null
    U.layout = view
    U.renderTop()
    workspace()
    reveal(U.v.focus, view === 'Ranges')
    U.navigate()
  }
  Object.assign(U, {
    solo,
    devices,
    sidebar,
    toggleMap,
    workspace,
    swapEditor,
    selected,
    editorRegion,
    reveal,
    revealPart,
    into,
    setView,
    context,
    deskSpace,
    sizeBoard,
    fullEditor
  })
})(KNF, KNF.Instruments, KNF.Instruments.UI)
