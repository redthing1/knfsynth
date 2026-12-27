;(function (M, U) {
  'use strict'
  const { div, span, row, icon, short, pressed, menu, cmd, get, part, id, $, $$ } = U
  const { select, presets, cycle, save, openFile } = U.documents

  function renderTop() {
    const s = U.s
    const logo = div('brand')
    logo.innerHTML =
      '<svg viewBox="0 0 69 26" aria-label="KNF"><path transform="translate(8 3) skewX(-15)" stroke="currentColor" stroke-width="3.5" stroke-linejoin="round" fill="none" stroke-linecap="round" d="M0 0V20M15 0L0 10l15 10M22 20V0l15 20V0M45 20V0h14m-14 9.5h10"/></svg>'
    const device = U.host.device
      ? span('device-name', s.p.device)
      : U.segments('Instrument', ['Voice', 'Drum'], s.p.device, select)
    const preset = menu(
      'Choose a patch',
      () => [
        cmd('Try sounds with this pattern…', U.trySound, U.glyph('headphones')),
        ...presets().map((o) => cmd(o.name, () => U.load(o.key)))
      ],
      s.p.name,
      'preset'
    )
    preset.append(KNF.icon('down'))
    preset.id = 'patch'
    const file = menu(
      'Save, open or reset',
      () => [
        cmd('Save patch…', () => save(), 'check'),
        cmd('Save A + B…', () => save(true), 'check'),
        cmd('Open patch…', openFile, 'folder'),
        ...(U.host.device
          ? []
          : [
              s.kit
                ? cmd('Play ' + s.padData.name + ' in Voice', () => U.playAs(s.padData))
                : cmd('Play ' + U.midi(U.v.note) + ' in Drum', () => U.playAs())
            ]),
        cmd('Rename…', () =>
          U.ask('Patch name', s.p.name, (t) => s.edit('Rename patch', (p) => (p.name = t)))
        ),
        cmd('Reset this side', () => s.reset(), 'reset')
      ],
      '',
      'icon file',
      'folder'
    )
    const undo = id(
      icon('Undo', 'undo', () => s.undo()),
      'undo'
    )
    const redo = id(
      icon('Redo', 'redo', () => s.undo(true)),
      'redo'
    )
    const compare = U.segments('Compare', ['A', 'B'], s.active === 1 ? 'B' : 'A', (_, i) =>
      s.compare(i)
    )
    for (const [i, btn] of $$('button', compare).entries()) btn.title = s.bank[i].p.name
    const cp = short(
      'Copy current sound to the other side and edit it',
      s.active ? 'B → A' : 'A → B',
      () => s.duplicate(),
      'flat copy-side'
    )
    const view = U.segments('Workspace', M.recall.layouts, U.layout, (name) => U.setView(name))
    const help = id(icon('Playing and editing · ?', U.glyph('help'), U.help, 'icon'), 'help')
    const map = id(
      pressed(
        short('Show parts and routing', 'Parts', () => U.toggleMap()),
        $('#work').classList.contains('show-map')
      ),
      'show-map'
    )
    $('#top').replaceChildren(
      row('identity', logo, map, device),
      row(
        'library',
        file,
        icon('Previous patch', U.glyph('prev'), () => cycle(-1)),
        preset,
        icon('Next patch', U.glyph('next'), () => cycle(1))
      ),
      row('history', undo, redo),
      row('ab', compare, cp),
      id(
        div('status', id(div('readout'), 'value'), id(div('monitor-status'), 'monitor')),
        'status'
      ),
      row('views', view),
      row('actions', help)
    )
    historyButtons()
    read()
    monitorLabel()
  }
  function monitorLabel() {
    const slot = $('#monitor')
    if (!slot) return
    const { s } = U
    const m = get(s.monitor),
      solo = get(s.solo)
    slot.hidden = !m && !solo
    if (slot.hidden) {
      slot.replaceChildren()
      return
    }
    const name = m
      ? [part(m.id)?.name, U.tapName(m, s.band)].filter(Boolean).join(' · ')
      : 'Solo · ' + solo.name
    const label =
      m && solo
        ? 'Return to solo · ' + solo.name
        : solo
          ? 'Clear solo · ' + solo.name
          : 'Return to mix'
    const clear = short(label, '', () => (m ? U.listen('') : U.setSolo(s.solo)), 'flat clear-tap')
    if (m) clear.append(KNF.icon(U.glyph('headphones')))
    clear.append(span('', name))
    clear.append(KNF.icon('close'))
    slot.replaceChildren(clear)
  }
  function historyButtons() {
    const s = U.s
    for (const [id, list] of [
      ['undo', s.state.past],
      ['redo', s.state.future]
    ]) {
      const b = $('#' + id)
      if (!b) continue
      b.disabled = !list.length
      b.title = (id === 'undo' ? 'Undo' : 'Redo') + (list.length ? ' · ' + list.at(-1).name : '')
    }
  }

  function read(name, value, scope) {
    const n = $('#value')
    if (!n) return
    if (!name) {
      n.replaceChildren(
        span(
          'patch-caption',
          U.s.kit
            ? U.s.padData.name +
                ' · ' +
                U.s.group.length +
                (U.s.group.length === 1 ? ' part' : ' parts')
            : U.s.p.parts.length +
                ' ' +
                (U.s.p.parts.length === 1 ? 'part' : 'parts') +
                '  ·  ' +
                U.s.p.links.length +
                ' routes'
        )
      )
    } else {
      n.replaceChildren(
        span('control-name', name),
        span('control-value', value ?? ''),
        ...(scope ? [span('control-scope', scope)] : [])
      )
    }
  }
  function showParam(p) {
    const s = U.s,
      m = p.node
    if (!m) return
    const desc =
      m.kind === 'route'
        ? get(m.from).name + ' → ' + M.title(s.p, get(m.to), m.key)
        : M.title(s.p, m, p.key)
    read(
      desc,
      p.format(),
      s.scopeFor(m)
        ? s.has(m, p.key)
          ? s.scope === 'B'
            ? s.padData.alt
            : s.padData.main
          : 'Shared'
        : ''
    )
  }

  Object.assign(U, { renderTop, read, showParam, historyButtons, monitorLabel })
})(KNF.Instruments, KNF.Instruments.UI)
