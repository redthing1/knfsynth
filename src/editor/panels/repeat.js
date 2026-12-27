;(function (K, M, U) {
  'use strict'
  const {
    div,
    span,
    row,
    head,
    panel,
    short,
    pressed,
    icon,
    cmd,
    menu,
    live,
    motion,
    get,
    tint,
    power,
    choice,
    number,
    drag,
    midi,
    $
  } = U
  const accents = (m) => m.accentLength || m.length
  const pass = (m) => U.s.state.passes.get(m.id)
  const rules = () => U.s.p.mods.filter((m) => m.kind === 'repeat')
  const open = (m) => U.open(m.id)

  function ruleButton(b) {
    const m = get(b.rule)
    const badge = short(
      'Edit ' + m.name + ' on ' + b.name,
      span('', m.name),
      () => open(m),
      'flat repeat-link'
    )
    badge.prepend(K.marker(U.color(m)))
    return live(badge, (n) => n.classList.toggle('is-off', !m.on))
  }

  function repeatPreview(m) {
    const chart = short('Edit ' + m.name + ' steps', '', () => open(m), 'flat repeat-preview')
    const bars = Array.from({ length: M.limits.repeatSteps }, () => span(''))
    chart.append(...bars)
    live(chart, () => {
      bars.forEach((bar, i) => {
        bar.hidden = i >= m.length
        const note = m.grid[i]
        bar.dataset.action = note.action
        bar.style.setProperty('--level', m.grid[i % accents(m)].accent / 127)
        bar.style.setProperty('--gate', note.gate + '%')
      })
    })
    motion(chart, (info) =>
      bars.forEach((n, i) => n.classList.toggle('current', info.steps[m.id] === i))
    )
    return div(
      'repeat-mini',
      chart,
      row(
        'extras',
        choice(m, 'division', { arrows: false }),
        short('Edit ' + m.name, 'Edit steps', () => open(m))
      )
    )
  }

  function partTargets(m) {
    const { s, v } = U
    const area = div('repeat-targets')
    const others = s.p.parts.filter((b) => b.rule === m.id && b.pad !== s.pad)
    const targets = s.kit ? [...s.group, ...others] : s.p.parts
    for (const part of targets) {
      const selected = part.rule === m.id
      const assigned = get(part.rule)
      const action = selected
        ? 'Play directly'
        : assigned
          ? 'Move from ' + assigned.name + ' to ' + m.name
          : 'Play with ' + m.name
      const label = s.kit && part.pad !== s.pad ? get(part.pad).name + ' · ' + part.name : part.name
      const b = short(label + ' · ' + action, span('', label), () => {
        s.edit(action, () => M.repeat.assign(part, selected ? null : m))
      })
      b.dataset.assign = part.id
      if (assigned && !selected) b.prepend(K.marker(U.color(assigned)))
      area.append(pressed(b, selected))
    }
    area.onscroll = () => {
      v.targetScroll = area.scrollLeft
    }
    return area
  }

  function keep(m) {
    const take = () => M.repeat.capture(m, pass(m))
    const source = (result) => get(result.pad)?.name || midi(result.root)
    const button = short('Keep one cycle of played pitches', 'Keep pitches', () => {
      const result = take()
      if (result.reason) {
        U.say(result.reason)
        return
      }
      U.s.edit('Keep played pitches', () => M.repeat.imprint(m, result))
      U.say('Play ' + source(result) + ' to hear the captured pitches')
    })
    let latest
    const paint = () => {
      latest = pass(m)?.latest
      const result = take()
      button.setAttribute('aria-disabled', !!result.reason)
      if (result.reason) {
        button.title = result.reason
        return
      }
      const phrase = result.offsets.map((offset, i) =>
        offset === null ? (m.grid[i].action === 'tie' ? '—' : '·') : midi(result.root + offset)
      )
      button.title =
        'Last complete cycle · ' +
        phrase.join(' ') +
        '\nPlay ' +
        source(result) +
        ' · keeps gates and accents'
    }
    return motion(live(button, paint), () => {
      if (latest !== pass(m)?.latest) paint()
    })
  }

  function header(m) {
    const picker = menu(
      'Choose a repeat',
      () => rules().map((rule) => cmd(rule.name, () => open(rule))),
      span('', m.name),
      'flat repeat-name'
    )
    picker.prepend(K.marker(U.color(m)))
    picker.append(K.icon('down'))
    return head(
      'repeat-toolbar',
      row(
        'repeat-id',
        power(m),
        picker,
        K.gap(),
        icon('New repeat', 'plus', () => U.addMod('repeat')),
        menu(m.name + ' actions', () => U.modActions(m), '', 'plain')
      ),
      partTargets(m),
      ...U.repeatMidi(m, keep(m))
    )
  }

  function settings(m) {
    const field = (k, name) =>
      row(
        'repeat-field',
        span('', name || M.defs.repeat[k].name),
        M.defs.repeat[k].options ? choice(m, k, { arrows: false }) : number(m, k)
      )
    const advance = live(field('advance', 'Per key'), (n) => {
      n.inert = m.order === M.repeatOrder.chord || m.order === M.repeatOrder.last
    })
    const start = field('clock')
    start.title =
      'Press starts at step 1 · Beat waits for the grid · Join plays the nearest step now'
    return div(
      'repeat-setup',
      start,
      field('division'),
      field('swing'),
      field('order'),
      advance,
      field('velocity')
    )
  }

  // a dimmed column is a second view of the same step in the shorter cycle.
  function cells(lane, count, width, make) {
    for (let i = 0; i < width; i++) {
      const index = i % count
      const cell = make(index)
      cell.dataset.cell = index
      if (i >= count) {
        cell.classList.add('cycle-copy')
        if (!index) cell.classList.add('cycle-start')
      }
      lane.append(cell)
    }
  }
  const columnAt = (x, width) => Math.min(width - 1, Math.floor(x * width))

  function actionLane(m, count, width) {
    const lane = div('repeat-actions')
    const next = (i, tie) =>
      m.grid[i].action === (tie ? 'tie' : 'rest') ? 'hit' : tie ? 'tie' : 'rest'
    const set = (i, action) =>
      U.s.reshape(m, (grid) => {
        grid[i].action = action
      })
    cells(lane, count, width, (i) => {
      const b = short('Step ' + (i + 1), String(i + 1), (e) => {
        if (!e.detail) set(i, next(i, e.shiftKey))
      })
      b.oncontextmenu = (e) => {
        e.preventDefault()
        const actions = ['hit', 'rest', 'tie']
        K.openMenu(
          b,
          'Step ' + (i + 1),
          ['Hit', 'Rest', 'Tie to previous'].map((name) => ({ name })),
          actions.indexOf(m.grid[i].action),
          (j) => set(i, actions[j])
        )
      }
      return live(b, (n) => {
        const state = m.grid[i].action
        n.dataset.action = state
        pressed(n, state !== 'rest')
        n.title = 'Step ' + (i + 1) + ' · ' + state + ' · swipe to paint · Shift for ties'
        n.setAttribute('aria-label', 'Step ' + (i + 1) + ' · ' + state)
      })
    })
    const slot = (x) => columnAt(x, width)
    return drag(
      lane,
      'Paint steps',
      ({ x, ev }) => ({ index: slot(x), mode: next(slot(x) % count, ev.shiftKey) }),
      ({ x }, stroke) => {
        const at = slot(x)
        if (stroke.index === at && m.grid[at % count].action === stroke.mode) return
        U.s.reshape(m, (grid) => {
          for (let i = Math.min(at, stroke.index); i <= Math.max(at, stroke.index); i++)
            grid[i % count].action = stroke.mode
        })
        stroke.index = at
      }
    )
  }

  function values(m, count, width, key) {
    const lane = div('repeat-values repeat-' + key)
    const format = (v) => (key === 'gate' ? v + '%' : (v > 0 ? '+' : '') + U.fmt(v))
    const controls = Array.from({ length: count }, (_, i) => M.repeat.cell(U.s, m, i, key))
    cells(lane, count, width, (i) => {
      const control = controls[i]
      const field = div('repeat-value', K.number(control, { format }))
      return live(field, (n) => {
        const step = m.grid[i]
        control.set(step[key], true)
        n.dataset.action = step.action
        if (key === 'gate') n.style.setProperty('--gate', step.gate + '%')
      })
    })
    return lane
  }

  function accentLane(m, count, width) {
    const lane = div('repeat-accents')
    const params = Array.from({ length: count }, (_, i) => M.repeat.cell(U.s, m, i, 'accent'))
    const controls = []
    cells(lane, count, width, (i) => {
      const param = params[i]
      const number = K.number(param)
      controls.push(number)
      const column = div('accent-bar', span('accent-fill'), number)
      column.oncontextmenu = (e) => {
        e.preventDefault()
        K.entry(number)
      }
      return live(column, (n) => {
        const value = m.grid[i].accent
        param.set(value, true)
        n.title = 'Accent ' + (i + 1) + ' · ' + value + ' · drag to draw'
        n.style.setProperty('--level', value / 127)
      })
    })
    const slot = (x) => columnAt(x, width)
    const level = (y) => Math.max(1, Math.round((1 - y) * 127))
    return drag(
      lane,
      'Draw accents',
      ({ x, y, ev }) => {
        const index = slot(x)
        if (ev.altKey) {
          K.entry(controls[index])
          return false
        }
        if (ev.ctrlKey || ev.metaKey) {
          controls[index].parameter.reset()
          return false
        }
        return { index, value: level(y) }
      },
      ({ x, y }, a) => {
        const at = slot(x),
          value = level(y)
        if (at === a.index && m.grid[at % count].accent === value) return
        U.s.reshape(m, (grid) => {
          const distance = Math.abs(at - a.index)
          for (let i = 1; i < distance; i++) {
            const index = (a.index + i * Math.sign(at - a.index)) % count
            grid[index].accent = Math.round(a.value + ((value - a.value) * i) / distance)
          }
          grid[at % count].accent = value
        })
        a.index = at
        a.value = value
      }
    )
  }

  function output(m, count, width) {
    const notes = div('repeat-output')
    cells(notes, count, width, () => span(''))
    let lastHit
    const paint = () => {
      const heard = pass(m)
      for (const label of notes.children) {
        const i = Number(label.dataset.cell)
        const chord = heard?.live?.[i] || heard?.complete?.[i]
        const played = m.grid[i].action === 'hit' && chord ? chord.map((x) => midi(x.key)) : []
        label.textContent =
          played.length > 1 ? played[0] + ' +' + (played.length - 1) : played.join('')
        label.title = played.join(' · ')
        label.classList.toggle('earlier', !heard?.live?.[i])
      }
      lastHit = heard?.latest
    }
    return motion(live(notes, paint), () => {
      if (lastHit !== pass(m)?.latest) paint()
    })
  }

  // incoming MIDI is free of the step grid. list recent arrivals, newest first.
  function arrivals(m) {
    const lane = div('repeat-input')
    lane.title = 'Incoming MIDI · latest first · note and velocity'
    let last
    const paint = () => {
      const incoming = pass(m)?.incoming
      const current = incoming?.[0].channel === m.channel ? incoming : []
      if (last === current[0]) return
      last = current[0]
      lane.replaceChildren(
        ...current.map((note) => {
          const name = get(note.pad)?.name || midi(note.key)
          const chip = row('', span('', name), span('', note.v))
          chip.title = name + ' · velocity ' + note.v + ' · MIDI ' + note.channel
          return chip
        })
      )
    }
    return motion(live(lane, paint), paint)
  }

  function tracks(m) {
    const columns = div('repeat-tracks')
    let rows = [],
      notes,
      levels
    const rebuild = () => {
      const a = accents(m)
      if (notes === m.length && levels === a) return
      notes = m.length
      levels = a
      const width = Math.max(notes, levels)
      rows = [
        actionLane(m, notes, width),
        values(m, notes, width, 'pitch'),
        values(m, notes, width, 'gate'),
        accentLane(m, levels, width),
        output(m, notes, width)
      ]
      columns.style.setProperty('--cells', width)
      columns.replaceChildren(...rows, arrivals(m))
      for (const n of columns.querySelectorAll('[data-reactive]')) n.reactive()
    }
    rebuild()
    return motion(live(columns, rebuild), (info) => {
      for (const n of rows) {
        const idx = (n.classList.contains('repeat-accents') ? info.accents : info.steps)[m.id]
        if (n.index === idx) continue
        n.children[n.index]?.classList.remove('current')
        n.children[idx]?.classList.add('current')
        n.index = idx
      }
    })
  }

  function labels(m) {
    const length = number(m, 'length')
    const cycle = number(m, 'accentLength', { format: (v) => v || '=' })
    cycle.title = 'Accent steps · = follows Notes'
    return div(
      'repeat-labels',
      row('', span('', 'Notes'), length),
      span('', 'Pitch'),
      span('', 'Gate'),
      row('', span('', 'Accents'), cycle),
      live(span(''), (n) => {
        n.textContent = m.channel && m.playback ? 'MIDI in' : 'Played'
      })
    )
  }
  function repeatEditor() {
    const { s, v } = U
    const selected = get(v.rule)
    const m = selected?.kind === 'repeat' ? selected : get(s.recentPart?.rule) || rules()[0]
    v.rule = m.id
    const scroll = div('repeat-scroll', labels(m), tracks(m))
    scroll.onscroll = () => {
      v.scroll[m.id] = scroll.scrollLeft
    }
    const editor = tint(
      panel('repeat-editor inset', header(m), div('repeat-body', settings(m), scroll)),
      m
    )
    editor.dataset.module = m.id
    requestAnimationFrame(() => {
      if (editor.isConnected) {
        scroll.scrollLeft = v.scroll[m.id] || 0
        $('.repeat-targets', editor).scrollLeft = v.targetScroll || 0
      }
    })
    return live(editor, (n) => n.classList.toggle('receiving', !!m.channel && !!m.playback))
  }
  Object.assign(U, { repeatEditor, repeatPreview, ruleButton })
})(KNF, KNF.Instruments, KNF.Instruments.UI)
