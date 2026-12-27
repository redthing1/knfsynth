;(function (K, M, U) {
  'use strict'
  const {
    span,
    div,
    row,
    panel,
    head,
    menu,
    cmd,
    short,
    pressed,
    icon,
    val,
    param,
    number,
    fader,
    ms,
    live,
    get,
    drag,
    midi,
    fmt
  } = U
  const movements = () => M.atStrike(U.s.p)
  const free = (m, e) => M.math.lfo(m, M.math.clockTime(U.s.p.seq, e) / M.math.duration(U.s.p, m))
  const sampled = (m, e) => e.holds[m.id] ?? free(m, e)
  function laneSource() {
    const a = movements()
    if (U.v.lockMod === 'velocity') return null
    return a.find((m) => m.id === U.v.lockMod) || a[0]
  }
  function chooseSource(m) {
    const items = [{ id: 'velocity', name: 'Velocity' }, ...movements()]
    const b = menu(
      'Edit performance lane',
      items.map((o) =>
        cmd(o.name, () => {
          U.v.lockMod = o.id
          showPattern()
        })
      ),
      m?.name || 'Velocity',
      'key lane-picker'
    )
    b.append(K.icon('down'))
    return b
  }
  function sequenceHeader() {
    const { s } = U,
      seq = s.p.seq
    const length = menu(
      'Length of pattern',
      M.patternLengths.map((n) =>
        cmd(n + ' steps', () =>
          s.arrange('Pattern length', ({ seq }) => {
            seq.steps = n
            seq.events = seq.events.filter((e) => e.step < n)
          })
        )
      ),
      seq.steps + ' steps'
    )
    return head(
      'pattern-head',
      U.pair(seq, 'bpm', 'Tempo'),
      U.pair(seq, 'swing', 'Swing'),
      length,
      K.gap(),
      short('Try sounds with this pattern', 'Try sounds…', U.trySound),
      short('Clear all events · undo to restore', 'Clear', () =>
        s.arrange('Clear performance', ({ seq }) => (seq.events = []))
      )
    )
  }
  function add(step, pad, alt = false, key = null) {
    const { s, v } = U
    const pitch = key ?? pad?.key ?? v.note
    const found = s.p.seq.events.find(
      (e) => e.step === step && (pad ? e.pad === pad.id : e.key === pitch)
    )
    if (found) {
      pick(found)
      return
    }
    s.arrange('Add strike', (p) => {
      const e = M.addEvent(p, step, {
        key: pitch,
        v: alt ? 61 : 101,
        pad: pad?.id || '',
        alt: pad ? alt : false
      })
      v.event = e.id
    })
  }
  function changeHit(name, hit, edit) {
    U.s.arrange(name, ({ seq }) =>
      edit(
        seq.events.find((e) => e.id === hit.id),
        seq
      )
    )
  }
  function remove(e) {
    U.s.arrange('Remove strike', ({ seq }) => {
      seq.events = seq.events.filter((hit) => hit.id !== e.id)
    })
  }
  function pick(e) {
    U.v.event = e.id
    if (e.pad && U.s.pad !== e.pad) U.selectPad(e.pad, '')
    else showPattern()
  }
  function drums(seq, table) {
    const { s, v } = U
    for (const pad of s.p.pads) {
      const r = row(
        'beat-lane',
        pressed(
          short('Edit ' + pad.name, pad.name, () => U.selectPad(pad.id, ''), 'lane-name'),
          s.pad === pad.id
        )
      )
      const hits = div('steps')
      const padNotes = seq.events.filter((e) => e.pad === pad.id)
      for (let i = 0; i < seq.steps; i++) {
        const ev = padNotes.find((e) => e.step === i)
        const b = short(
          pad.name +
            ' · ' +
            (i + 1) +
            (ev ? ' · ' + (ev.alt ? pad.alt : pad.main) + ' ' + ev.v : ''),
          '',
          (e) => {
            if (!ev) add(i, pad, e.shiftKey || (s.pad === pad.id && s.scope === 'B'))
            else if (e.shiftKey) changeHit('Alternate stroke', ev, (hit) => (hit.alt = !hit.alt))
            else if (v.event === ev.id) remove(ev)
            else pick(ev)
          },
          'cell'
        )
        b.dataset.step = i
        b.dataset.slot = pad.id
        if (ev) styleHit(b, ev)
        hits.append(b)
      }
      r.append(hits)
      table.append(r)
    }
  }
  function styleHit(b, e) {
    b.dataset.event = e.id
    b.classList.toggle('alt', !!e.alt)
    b.classList.toggle('picked', U.v.event === e.id)
    live(b, (n) => {
      n.style.setProperty('--vel', e.v / 127)
      n.classList.toggle('is-held', Object.keys(e.holds).length > 0)
    })
  }
  function notes(seq, table) {
    const { s, v } = U
    const pitches = new Set([v.note, ...seq.events.map((e) => e.key)])
    for (const key of [...pitches].sort((a, b) => b - a)) {
      const lane = row(
        'beat-lane',
        short('Play ' + midi(key), midi(key), () => U.poke(key), 'lane-name')
      )
      const steps = div('steps')
      for (let i = 0; i < seq.steps; i++) {
        const ev = seq.events.find((e) => e.step === i && e.key === key)
        const b = short(
          midi(key) + ' · ' + (i + 1),
          '',
          (e) => {
            if (!ev) add(i, null, e.shiftKey, key)
            else if (e.shiftKey) remove(ev)
            else pick(ev)
          },
          'cell'
        )
        b.dataset.step = i
        b.dataset.pitch = key
        if (ev) styleHit(b, ev)
        steps.append(b)
      }
      lane.append(steps)
      table.append(lane)
    }
  }
  function inspect(e) {
    const { s, v } = U,
      seq = s.p.seq
    if (!e)
      return row(
        'empty-inspect',
        span(
          'quiet',
          s.kit ? 'Choose a cell to add a hit.' : 'Play a key, then add it to the pattern.'
        ),
        !s.kit && short('Add note', '+ ' + midi(v.note), () => add(0))
      )
    const group = div('note-edit')
    function step(by) {
      changeHit('Move strike', e, (hit, seq) => {
        const next = (hit.step + by + seq.steps) % seq.steps
        const other = seq.events.find(
          (o) => o.step === next && (hit.pad ? o.pad === hit.pad : o.key === hit.key)
        )
        if (other) other.step = hit.step
        hit.step = next
      })
    }
    const pad = s.p.pads.find((d) => d.id === e.pad)
    const move = live(span('step-number'), (n) => (n.textContent = e.step + 1))
    group.append(
      row(
        'event-title',
        icon('Move earlier', U.glyph('prev'), () => step(-1)),
        move,
        icon('Move later', U.glyph('next'), () => step(1)),
        K.gap(),
        short('Audition strike', pad?.name || midi(e.key), () => U.poke(e.key, e)),
        K.gap(),
        icon('Delete strike', 'close', () => remove(e))
      )
    )
    if (pad)
      group.append(
        U.segments('Stroke', [pad.main, pad.alt], e.alt ? pad.alt : pad.main, (_, i) =>
          changeHit('Articulation', e, (hit) => (hit.alt = !!i))
        )
      )
    else
      group.append(row('setting-line', U.pair(e, 'key', 'MIDI', true), U.pair(e, 'hold', 'Gate')))
    group.append(row('setting-line', U.pair(e, 'v', 'Vel'), U.pair(e, 'offset', 'Shift')))
    const m = laneSource()
    if (m) {
      const value = live(span('hold-value'), (n) => (n.textContent = fmt(sampled(m, e), 2)))
      const hold = short('Keep the current ' + m.name + ' value on this strike', 'Hold', () => {
        changeHit('Hold movement on one strike', e, (hit) => {
          if (hit.holds[m.id] != null) delete hit.holds[m.id]
          else hit.holds[m.id] = sampled(m, hit)
        })
      })
      live(hold, (n) => {
        n.textContent = e.holds[m.id] == null ? 'Hold' : 'Free'
        pressed(n, e.holds[m.id] != null)
        n.title =
          e.holds[m.id] == null
            ? 'Hold this strike at its current value'
            : 'Follow the movement again'
      })
      hold.dataset.lock = m.id
      group.append(row('hold-line', span('lock-name', m.name), value, hold))
    } else if (!s.kit)
      group.append(
        short('Use the last played pitch', '+ ' + midi(v.note), () => add((e.step + 1) % seq.steps))
      )
    return group
  }
  function lane(seq, selected) {
    const { s, v } = U,
      m = laneSource(),
      steps = seq.steps
    const key = selected?.key ?? v.note,
      pad = selected?.pad || s.pad
    const events = seq.events.filter((e) => (s.kit ? e.pad === pad : e.key === key))
    const g = U.canvas(
      m
        ? 'Drag a point to hold a value on one strike. Free follows the curve again.'
        : 'Drag the height of a strike for its velocity.',
      'performance-lane'
    )
    if (m) U.tint(g, m)
    const scale = () => M.math.stepTime(seq.bpm)
    const x = (e) => (M.math.clockTime(seq, e) / scale() + 0.5) / steps
    const y = (e) => (m ? 0.5 - 0.397 * sampled(m, e) : 0.9 - (0.8 * e.v) / 127)
    const line = g.trace('performance-curve')
    const marks = events.map((e) => [e, g.trace('stem'), g.handle(e.id, 'strike-value')])
    const cursor = g.handle('Playhead', 'locator')
    cursor(-1, 0)
    U.motion(g, (i) => cursor(i.playing ? (i.seq / scale() + 0.5) / steps : -1, 0))
    live(g, () => {
      if (m) {
        const cycles = (steps * scale()) / M.math.duration(s.p, m)
        line(
          U.curve(
            Math.max(240, Math.ceil(16 * cycles)),
            (t) => 0.5 - 0.397 * M.math.lfo(m, (t - 0.5 / steps) * cycles)
          )
        )
      }
      for (const [e, stem, place] of marks) {
        const el = g.querySelector('[data-name="' + e.id + '"]')
        el.classList.toggle('picked', e.id === v.event)
        el.classList.toggle('frozen', !!m && e.holds[m.id] != null)
        // The stem shows the difference between a held strike and the
        // moving value it would have received at that time.
        const start = m ? 0.5 - 0.397 * free(m, e) : 0.94
        const px = x(e)
        stem('M' + px * 360 + ' ' + start * 100 + 'V' + 100 * y(e))
        place(px, y(e))
      }
    })
    drag(
      g,
      m ? 'Shape one strike' : 'Change velocity',
      (q) => {
        const hit = events
          .map((e) => [Math.abs(q.x - x(e)) * q.w, e])
          .sort((a, b) => a[0] - b[0])[0]
        if (!hit || hit[0] > Math.max(16, (q.w / steps) * 0.6)) return false
        v.event = hit[1].id
        return { owner: hit[1], start: y(hit[1]) }
      },
      (q, { owner: e, start }) => {
        if (Math.abs(q.dy * q.h) < 1) return
        const pos = q.ev.shiftKey ? start + q.dy * 0.15 : q.y
        if (m) {
          e.holds[m.id] = M.clamp((0.5 - pos) / 0.397, -1, 1)
          U.audio.value(e, 'holds', e.holds)
          U.read(m.name + ' · strike ' + (e.step + 1), fmt(e.holds[m.id], 3))
        } else s.update(e, 'v', ((0.9 - pos) * 127) / 0.8)
        U.refresh()
      },
      () => showPattern()
    )
    return row('lane-controls', chooseSource(m), g)
  }
  function showPattern() {
    if (U.v.aux !== 'Pattern') return
    const area = U.$('#lower')
    const focus = document.activeElement?.closest('.pattern-grid .cell')?.dataset
    const { s, v } = U,
      seq = s.p.seq
    const table = div('pattern-grid')
    const e =
      seq.events.find((n) => n.id === v.event) ||
      seq.events.find((n) => n.pad === s.pad) ||
      seq.events[0]
    v.event = e?.id
    table.style.setProperty('--steps', seq.steps)
    if (s.kit) drums(seq, table)
    else notes(seq, table)
    table.addEventListener('contextmenu', (ev) => {
      const id = ev.target.closest('[data-event]')?.dataset.event
      if (id) {
        ev.preventDefault()
        remove(get(id))
      }
    })
    const group = div('pattern-body', div('sequence', table, lane(seq, e)), inspect(e))
    group.style.setProperty('--steps', seq.steps)
    area.replaceChildren(panel('pattern inset', sequenceHeader(), group))
    if (!v.fold) {
      table.scrollTop = v.noteScroll || 0
      table.onscroll = () => {
        v.noteScroll = table.scrollTop
      }
      if (focus) {
        const column = '[data-step="' + focus.step + '"]'
        const line = focus.slot
          ? '[data-slot="' + focus.slot + '"]'
          : '[data-pitch="' + focus.pitch + '"]'
        table.querySelector(line + column)?.focus({ preventScroll: true })
      }
    }
    U.refresh()
  }
  Object.assign(U, { showPattern })
})(KNF, KNF.Instruments, KNF.Instruments.UI)
