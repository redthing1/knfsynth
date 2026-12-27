;(function (K, M, U) {
  'use strict'
  const {
    menu,
    cmd,
    short,
    head,
    panel,
    row,
    span,
    div,
    icon,
    pressed,
    power,
    knob,
    choice,
    number,
    live,
    canvas,
    curve,
    drag,
    param,
    ms,
    midi,
    $,
    into
  } = U
  function choosePad(d) {
    const s = U.s,
      v = U.v
    s.select(d.id)
    v.part = s.group[0].id
    v.focus = s.group[0].sources[0].id
    v.kept = []
    v.slots = []
    v.event = null
    v.follow = {}
  }
  function createPad(kind, data, share = false) {
    const s = U.s
    U.listen('')
    const d = s.edit('Add pad', (p) => {
      let d
      if (data) d = M.pastePad(p, data, share)
      else {
        d = M.addPad(p, 'Pad', M.nextKey(p))
        const tone =
          kind === 'osc' ? { shape: 0, width: 0 } : kind === 'noise' ? { tone: 12000 } : {}
        M.addPart(p, kind, kind === 'noise' ? 'Noise' : 'Tone', d.id, tone, {
          a: 0.3,
          d: 210,
          s: 0,
          level: -6
        })
      }
      choosePad(d)
      return d
    })
    U.reveal(U.v.focus)
    into($('[data-pad="' + d.id + '"]'), $('.pads'))
    into($('[data-mix="' + d.id + '"]'), $('.mixer'))
  }
  function newPad() {
    const list = M.synths.map((k) => cmd('New · ' + M.labels[k], () => createPad(k)))
    if (U.padClip)
      list.unshift(cmd('Paste ' + U.padClip.pad.name, () => createPad(null, U.padClip)))
    list.push(cmd('Borrow pad…', () => U.borrow(true, (data) => createPad(null, data))))
    return list
  }
  function padActions(d) {
    const s = U.s
    const rename = (field, label) =>
      U.ask(label, d[field], (text) => {
        if (
          field !== 'name' &&
          (text === 'Shared' || text === d[field === 'alt' ? 'main' : 'alt'])
        ) {
          U.say('Choose distinct stroke names')
          return
        }
        s.edit(
          'Rename ' + label,
          (p) =>
            (d[field] =
              field === 'name'
                ? M.unique(
                    p.pads.filter((t) => t !== d),
                    text
                  )
                : text)
        )
      })
    const trigger = () =>
      U.ask('MIDI trigger · 12–108', d.key.toString(), (text) => {
        const k = Number(text)
        if (!Number.isInteger(k) || k < 12 || k > 108) {
          U.say('Use a MIDI key between 12 and 108')
          return
        }
        const used = s.p.pads.find((t) => t.key === k)
        if (used) {
          U.say(midi(k) + ' plays ' + used.name)
          return
        }
        s.edit('Change MIDI trigger', (p) => {
          d.key = k
          for (const e of p.seq.events) if (e.pad === d.id) e.key = k
        })
      })
    const list = [
      ...(U.host.device ? [] : [cmd('Play ' + d.name + ' in Voice', () => U.playAs(d))]),
      cmd('Rename ' + d.name, () => rename('name', 'Pad name')),
      cmd('Stroke 1 · ' + d.main, () => rename('main', 'First stroke')),
      cmd('Stroke 2 · ' + d.alt, () => rename('alt', 'Second stroke')),
      cmd('MIDI trigger · ' + midi(d.key) + ' (' + d.key + ')', trigger),
      cmd('Choke · ' + (d.choke || 'None'), (anchor) => {
        const set = (name) => s.edit('Set choke group', () => (d.choke = name))
        const names = [...new Set(s.p.pads.map((other) => other.choke).filter(Boolean))]
        const options = [
          cmd('None', () => set('')),
          ...names.map((n) => cmd(n, () => set(n))),
          cmd('New group…', () => U.ask('Choke group', '', set))
        ]
        K.openMenu(anchor, 'Choke group', options, null, (i) => options[i].action())
      }),
      cmd('Copy pad', () => {
        U.padClip = M.copyPad(s.p, d)
        U.say(d.name + ' copied · paste from + Pad')
      }),
      cmd('Duplicate · share modulation', () => createPad(null, M.copyPad(s.p, d), true)),
      cmd('Duplicate · independent', () => createPad(null, M.copyPad(s.p, d)))
    ]
    if (s.p.pads.length > 1)
      list.push(
        cmd('Remove ' + d.name + ' and its hits', () => {
          s.edit('Remove pad', (p) => {
            M.removePad(p, d)
            if (s.pad === d.id) choosePad(p.pads[0])
          })
        })
      )
    return list
  }
  function mixer() {
    const s = U.s
    const n = div('motions mixer')
    for (const d of s.p.pads) {
      const play = icon('Hear ' + d.name, 'right', (e) => U.strike(d, e.shiftKey), 'icon')
      const name = pressed(
        short('Edit ' + d.name, d.name, () => U.selectPad(d.id), 'flat mix-name'),
        s.pad === d.id
      )
      const header = head(
        'motion-header',
        power(d),
        name,
        K.gap(),
        U.solo(d),
        menu(d.name + ' settings', () => padActions(d), '', 'plain')
      )
      const level = knob(d, 'level'),
        pan = knob(d, 'pan')
      const pair = row(
        'tune-pad',
        play,
        span('key-name', 'In ' + d.key),
        K.gap(),
        number(d, 'note', { arrows: true, format: midi })
      )
      const ch = panel('kit-strip', header, row('pad-rotaries', level, pan), pair)
      ch.dataset.mix = d.id
      if (d.choke) ch.title = 'Choke group · ' + d.choke
      live(ch, (b) =>
        b.classList.toggle(
          'quiet-pad',
          !d.on || (s.solo && s.solo !== d.id && M.partOf(s.p, s.solo)?.pad !== d.id)
        )
      )
      n.append(ch)
    }
    n.append(velocityPanel(s.p.main))
    return n
  }

  function velocityPanel(output) {
    const plot = canvas('Drag for the effect of velocity on volume', 'touch')
    const path = plot.trace()
    const position = (v) => 0.92 - 0.82 * M.math.touch(v, output.velocity, output.floor)
    live(plot, () => path(curve(130, position)))
    const playing = plot.handle('Velocity', 'node')
    playing(-1, 0)
    U.motion(plot, (i) => {
      const v = i?.x?.velocity
      playing(v ?? -1, v == null ? 0 : position(v))
    })
    drag(
      plot,
      'Velocity to level',
      () => true,
      (q) => U.s.update(output, 'velocity', (q.y - 0.5) * -200)
    )
    return panel(
      'player-block',
      head('motion-header', 'Velocity → Level', K.gap(), U.pair(output, 'floor', 'Floor')),
      row('player-content', plot, knob(output, 'velocity'))
    )
  }

  function transition(output, key) {
    const poly = key === 'restrike'
    const limit = M.defs.main[key].max
    const title = poly
      ? 'Drag to fade the previous note on the same key · zero lets it ring'
      : 'Drag for glide time between overlapping keys'
    const plot = canvas(title, key)
    if (poly) plot.trace('base-line')('M72 96L75 16H360')
    const line = plot.trace()
    live(plot, () => {
      const duration = output[key]
      const end = 72 + 270 * Math.sqrt(duration / limit)
      if (poly) {
        line(duration ? 'M0 40H72L' + end + ' 95' : 'M0 40H360')
        plot.text('Same key · ' + (duration ? ms(duration) + ' fade' : 'let ring'))
      } else {
        line('M0 81H72L' + end + ' 18H360')
        plot.text(ms(duration) + ' · overlap')
      }
    })
    drag(
      plot,
      poly ? 'Same-key fade' : 'Glide time',
      () => true,
      (q) => U.s.update(output, key, limit * M.clamp((q.x - 0.2) / 0.75) ** 2)
    )
    const controls = row('player-content', plot, knob(output, key))
    return live(controls, (n) => {
      n.hidden = poly !== (output.mode === 0)
    })
  }

  function keys() {
    const output = U.s.p.main
    const mode = choice(output, 'mode', { group: true })
    const left = panel(
      'player-block',
      head('motion-header', 'Keys', K.gap(), mode),
      transition(output, 'restrike'),
      transition(output, 'glide')
    )
    const right = panel(
      'player-block play-mode',
      head('motion-header', 'Instrument', K.gap(), U.pair(output, 'voices', 'Voices', true)),
      row('player-content', knob(output, 'tune'), knob(output, 'stereo'), knob(output, 'level'))
    )
    return div('motions player', left, velocityPanel(output), right)
  }
  Object.assign(U, { newPad, padActions, mixer, playingControls: keys })
})(KNF, KNF.Instruments, KNF.Instruments.UI)
