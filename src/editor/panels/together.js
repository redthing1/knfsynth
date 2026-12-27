// A temporary group of full editors shares the controls on the strip or
// the destinations of a gesture. The regular Desk and its pins stay put.
;(function (K, M, U) {
  'use strict'
  const { span, row, div, short, live, pressed, part, get, $, $$ } = U
  function available(paths) {
    const ids = new Set(),
      fields = new Set()
    for (const path of paths) {
      const [id, key] = path.split('.')
      const m = get(id),
        b = part(id)
      if (!m || !M.targetTypes.has(m.kind) || !M.defs[m.kind][key] || (b && b.pad !== U.s.pad))
        continue
      fields.add(path)
      ids.add(id)
    }
    return { ids: [...ids], fields }
  }
  function button(title, paths) {
    const { ids, fields } = available(paths)
    if (!ids.length) return null
    const label =
      ids.length +
      (ids.length === 1 ? ' editor' : ' editors') +
      (U.s.kit && fields.size < new Set(paths).size ? ' here' : '')
    const same = () => U.v.together?.title === title && U.v.together.paths.join() === paths.join()
    const name =
      'Open ' + label + ' together · ' + title + (U.s.kit ? ' · current pad and shared output' : '')
    return live(
      short(
        name,
        label,
        () => {
          if (same() && !U.v.bankId) {
            back()
            return
          }
          const { v } = U
          if (!v.together && !v.bankId) v.scroll[U.layout] = $('#editors').scrollTop
          const editors = $('#editors')
          const previous = v.together?.previous || {
            focus: v.focus,
            part: v.part,
            width: editors.clientWidth,
            height: editors.clientHeight
          }
          v.together = { title, previous, paths: [...paths], ids, fields }
          v.bankId = null
          v.scroll.Together = 0
          if (!ids.includes(v.focus)) v.focus = ids[0]
          v.part = part(v.focus)?.id || 'bus'
          U.toggleMap(false)
          U.workspace()
        },
        'key together-button'
      ),
      (n) => pressed(n, same() && !U.v.bankId)
    )
  }
  function refreshGroup(allowed) {
    const { v } = U,
      a = v.together
    if (!a) return
    const current = available(a.paths)
    if (!current.ids.length || !allowed.has(v.focus) || !current.ids.includes(v.focus)) {
      v.together = null
      return
    }
    Object.assign(a, current)
  }
  function back() {
    const { v } = U
    if (!v.together) return
    const { focus, part, width, height } = v.together.previous
    v.together = null
    v.bankId = null
    v.focus = focus
    v.part = part
    U.workspace()
    const editors = $('#editors')
    if (editors.clientWidth !== width || editors.clientHeight !== height) U.reveal(v.focus)
    U.revealPart()
  }
  function header(region) {
    const group = U.v.together
    const strip = row('desk-chain')
    for (const id of group.ids) {
      const name = (part(id)?.name || 'Shared') + ' · ' + get(id).name
      const b = short('Show ' + name, name, () => U.open(id), 'node-button')
      b.dataset.jump = id
      strip.append(b)
    }
    region.append(
      short('Back to ' + U.layout, '‹ ' + U.layout, back),
      span('desk-owner', group.title),
      strip
    )
  }
  function board() {
    const group = U.v.together
    const n = div('board together')
    for (const id of group.ids) {
      n.append(U.fullEditor(get(id)))
    }
    for (const setting of $$('[data-knob]', n)) {
      if (group.fields.has(setting.dataset.knob)) setting.classList.add('gathered')
    }
    n.fit = () => {
      const { cols } = U.deskSpace(n.parentNode)
      const across = group.ids.length === 3 && n.parentNode.clientWidth >= 1038
      U.sizeBoard(n, across ? 3 : Math.min(cols, group.ids.length), group.ids.length)
      if (across) n.style.maxHeight = '510px'
    }
    return n
  }
  U.together = { button, refreshGroup, header, board, back }
})(KNF, KNF.Instruments, KNF.Instruments.UI)
