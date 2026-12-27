// Detailed editing borrows the central area. The current pad, playing notes,
// modulation source palette, dock, pins and ordinary workspace stay intact.
;(function (K, M, U) {
  'use strict'
  const {
    div,
    row,
    span,
    head,
    panel,
    short,
    live,
    menu,
    cmd,
    choice,
    knob,
    val,
    fmt,
    canvas,
    svg,
    drag
  } = U
  const T = M.math
  const data = (m) => val(m, 'partials')
  const opening = new WeakMap()
  function initial(m) {
    const drawing = data(m)
    if (!opening.has(drawing)) opening.set(drawing, M.bank.strongest(drawing))
    return opening.get(drawing)
  }
  const selection = (m) => U.s.frameKey(m, 'partial')
  const state = (m) => {
    const key = selection(m)
    const moving = data(m).points.length > 1
    const v = (U.v.frames[key] ||= {
      mode: moving ? 'Curves' : 'Group',
      i: initial(m),
      left: 0
    })
    if (!moving && v.mode === 'Curves') v.mode = 'Level'
    return v
  }
  const frame = (m) => data(m).points[U.fieldIndex(m)]
  // painting an overview must not create a saved editor selection.
  const index = (m, editing = false) => {
    const i = editing ? state(m).i : (U.v.frames[selection(m)]?.i ?? initial(m))
    return Math.min(i, data(m).group.length - 1)
  }
  const choose = (m, i) => {
    state(m).i = i
    U.refresh()
  }
  const level = (x) => (x ? Math.max(-96, 20 * Math.log10(x)) : -96)
  const height = (x) => M.clamp(1 + level(x) / 72)
  const number = (i) => i + 1
  const values = {
    Level: {
      min: -96,
      max: 0,
      unit: 'dB',
      home: -24,
      digits: 2,
      get: (m, i) => level(frame(m).levels[i]),
      set: (x, f, i, v) => (f.levels[i] = v <= -96 ? 0 : 10 ** (v / 20)),
      position: (v) => M.clamp(1 + v / 72),
      value: (h) => (h === 0 ? -96 : 72 * (h - 1))
    },
    Phase: {
      min: -180,
      max: 180,
      unit: '°',
      home: 0,
      digits: 2,
      get: (m, i) => 360 * frame(m).phases[i],
      set: (x, f, i, v) => (f.phases[i] = v / 360),
      position: (v) => 0.5 + v / 360,
      value: (h) => 360 * (h - 0.5)
    },
    Tune: {
      min: -1200,
      max: 1200,
      unit: 'ct',
      home: 0,
      digits: 2,
      get: (m, i) => data(m).offsets[i],
      set: (x, f, i, v) => (x.offsets[i] = v),
      position: (v) => 0.5 + Math.sign(v) * Math.sqrt(Math.abs(v) / 1200) * 0.5,
      value: (h) => 1200 * Math.sign(h - 0.5) * (2 * h - 1) ** 2
    }
  }
  function openBank(m) {
    const v = U.v
    if (!v.bankId) v.scroll[U.$('#editors').dataset.layout] = U.$('#editors').scrollTop
    if (v.bankId !== m.id) v.scroll.Partials = 0
    v.focus = v.bankId = m.id
    v.part = U.part(m.id).id
    U.toggleMap(false)
    U.workspace()
  }
  function closeBank() {
    if (U.v.together) {
      U.v.bankId = null
      U.workspace()
      return
    }
    U.setView(U.layout)
  }
  // This editor follows one partial as the user changes frames. Superficial
  // selection changes must never create a drawing or a stroke exception.
  function readout(m, label) {
    const info = values[label],
      s = U.s
    const p = new K.Parameter({ name: 'Partial ' + label, ...info, initial: info.get(m, index(m)) })
    const input = K.number(p)
    let sync = true,
      held = false
    p.watch(() => {
      if (sync || s !== U.s || U.get(m.id) !== m) return
      if (p.editing && !held) {
        held = true
        s.begin('Partial ' + label)
      }
      s.reshape(m, (x) => info.set(x, x.points[U.fieldIndex(m)], index(m), p.value))
    })
    const end = p.end.bind(p)
    p.end = (cancel) => {
      end(cancel)
      if (held && s === U.s) s.finish(cancel)
      held = false
    }
    sync = false
    live(input, () => {
      if (!p.editing) {
        sync = true
        p.set(info.get(m, index(m)))
        sync = false
      }
    })
    return row('pair', span('pair-name', label), input)
  }
  function navigator(m) {
    const n = data(m).group.length
    if (n === 1) return span('', '1')
    const p = new K.Parameter({
      name: 'Partial number',
      min: 1,
      max: n,
      step: 1,
      initial: index(m) + 1,
      change: (t) => {
        if (index(m) === t.value - 1) return
        choose(m, t.value - 1)
        const target = U.$('.bank-axis')?.children[t.value - 1]
        if (target) U.into(target, U.$('.bank-scroll'))
      }
    })
    return live(K.number(p, { arrows: true }), () => {
      if (!p.editing) p.set(index(m) + 1)
    })
  }
  function barGraph(m) {
    const s = U.s,
      v = state(m),
      n = data(m).group.length
    const plot = canvas(
      'Click to select. Drag across bars to draw. Shift drags one value.',
      'bank-bars'
    )
    const axis = div('bank-axis')
    axis.style.gridTemplateColumns = 'repeat(' + n + ',1fr)'
    const band = svg('rect', { width: 360 / n, height: 100, y: 0, class: 'partial-focus' })
    plot.svg.append(band)
    const bars = Array.from({ length: n }, (_, i) => {
      const bar = svg('rect', {
        x: (360 * (i + 0.12)) / n,
        width: (360 * 0.76) / n,
        class: 'column'
      })
      plot.svg.append(bar)
      axis.append(span('bar-tick', number(i)))
      return bar
    })
    const iAt = (x) => Math.min(n - 1, Math.floor(n * x))
    const axisChoose = (e) => {
      const r = axis.getBoundingClientRect()
      choose(m, iAt(M.clamp((e.clientX - r.left) / r.width)))
    }
    axis.onpointerdown = (e) => {
      axisChoose(e)
      axis.setPointerCapture(e.pointerId)
    }
    axis.onpointermove = (e) => {
      if (axis.hasPointerCapture(e.pointerId)) axisChoose(e)
    }
    live(plot, () => {
      const x = data(m),
        f = frame(m),
        edit = values[v.mode]
      const bipolar = v.mode === 'Tune' || v.mode === 'Phase'
      plot.classList.toggle('bipolar', bipolar)
      plot.classList.toggle('group-mode', !edit)
      const floor = bipolar ? 50 : 98
      for (let i = 0; i < n; i++) {
        const bar = bars[i]
        const h = edit ? edit.position(edit.get(m, i)) : height(f.levels[i])
        const top = 98 - 96 * h
        bar.setAttribute('y', Math.min(floor, top))
        bar.setAttribute('height', Math.max(0.85, Math.abs(floor - top)))
        bar.classList.toggle('upper', !!x.group[i])
      }
      band.setAttribute('x', (360 * index(m)) / n)
      for (const a of axis.querySelectorAll('.current')) a.classList.remove('current')
      axis.children[index(m)].classList.add('current')
    })
    const hover = (i) => {
      const f = frame(m),
        t = data(m).offsets[i]
      const gain = f.levels[i] ? fmt(level(f.levels[i])) + ' dB' : 'Off'
      U.read(
        'Partial ' + number(i),
        gain + '  ·  ' + fmt(f.phases[i] * 360) + '°  ·  ' + fmt(t) + ' ct'
      )
    }
    plot.addEventListener('pointermove', (e) => {
      if (!e.buttons) hover(iAt(M.clamp(e.offsetX / plot.clientWidth)))
    })
    drag(
      plot,
      'Draw partials',
      (q) => {
        const i = iAt(q.x),
          field = values[v.mode]
        choose(m, i)
        return {
          i,
          start: i,
          h: M.clamp((0.98 - q.y) / 0.96),
          field,
          write: false,
          target: 1 - data(m).group[i],
          initial: field?.get(m, i),
          fine: q.ev.shiftKey
        }
      },
      (q, a) => {
        if (a.field && !a.write && Math.hypot(q.dx * q.w, q.dy * q.h) < 2) {
          hover(a.i)
          return
        }
        const i = a.fine ? a.start : iAt(q.x),
          h = M.clamp((0.98 - q.y) / 0.96)
        if (a.write && a.i === i && (!a.field || h === a.h)) return
        a.write = true
        choose(m, i)
        s.reshape(m, (x) => {
          const f = x.points[U.fieldIndex(m)]
          for (let j = Math.min(i, a.i); j <= Math.max(i, a.i); j++) {
            if (!a.field) {
              x.group[j] = a.target
              continue
            }
            const fraction = i === a.i ? h : a.h + ((h - a.h) * (j - a.i)) / (i - a.i)
            const t = a.field
            const value = a.fine
              ? M.clamp(a.initial - q.dy * 0.1 * (t.max - t.min), t.min, t.max)
              : t.value(fraction)
            t.set(x, f, j, value)
          }
        })
        a.i = i
        a.h = h
        hover(i)
      }
    )
    const content = div('bank-content', plot, axis)
    content.style.minWidth = n * 7 + 'px'
    const area = div('bank-scroll', content)
    area.onscroll = () => (v.left = area.scrollLeft)
    const observe = new ResizeObserver(() => {
      if (!area.isConnected) return observe.disconnect()
      const spacing = axis.clientWidth / n
      const interval = [1, 2, 4, 8].find((x) => x * spacing >= 27) || 8
      for (let i = 0; i < n; i++)
        axis.children[i].classList.toggle('numbered', (i + 1) % interval === 0 || i === 0)
      area.scrollLeft = v.left
    })
    observe.observe(area)
    return area
  }
  function group(m) {
    const s = U.s,
      b = U.part(m.id)
    const select = menu(
      'Choose partial group',
      () => {
        const i = index(m),
          n = i + 1
        return [
          ['All'],
          ['None'],
          ['Invert'],
          ['Odd'],
          ['Even'],
          ['One', 'Only ' + n],
          ['Above', n + ' and above'],
          ['Below', n + ' and below'],
          ['Multiples', 'Multiples of ' + n]
        ].map(([key, label]) =>
          cmd(label || key, () => s.reshape(m, (x) => M.bank.mask(x, key, i)))
        )
      },
      'Select'
    )
    select.append(K.icon('down'))
    const split = short('Split partial group into a new source', 'Split', () => {
      try {
        const phases = {}
        if (s.monitor) U.listen('')
        const id = s.edit('Split partial group', (p) => M.bank.extract(p, b, m, phases).id, {
          phases
        })
        U.v.bankId = null
        U.open(id, true)
      } catch (e) {
        U.say(e.message)
      }
    })
    live(split, (n) => {
      const why = s.local
        ? 'Switch to Shared to split the source'
        : !M.bank.canSplit(data(m))
          ? 'Select some of the partials'
          : b.sources.length >= M.limits.chain
            ? 'Source limit reached'
            : ''
      n.disabled = !!why
      n.title = why || n.getAttribute('aria-label')
    })
    const size = live(
      span('group-size'),
      (el) =>
        (el.textContent = data(m).group.reduce((x, y) => x + y) + ' / ' + data(m).group.length)
    )
    return row('bank-group', span('group-label', 'Group'), size, select, U.tap(m, 'group'), split)
  }
  function count(m) {
    const s = U.s
    function set(n) {
      if (n === data(m).group.length) return
      if (!Number.isInteger(n) || n < 1 || n > 128) return U.say('Choose 1–128 partials')
      s.edit('Resize partial bank', () => s.reshape(m, (x) => M.bank.resize(x, n)))
    }
    const size = menu(
      'Number of partials',
      () =>
        [8, 16, 24, 32, 42, 64, 96, 128]
          .map((n) => cmd(String(n), () => set(n)))
          .concat(
            cmd('Other…', () =>
              U.ask('Partials · 1–128', String(data(m).group.length), (t) => set(Number(t)))
            )
          ),
      data(m).group.length + ' partials'
    )
    size.append(K.icon('down'))
    return size
  }
  // Phase is easier to judge in a waveform. Reconstruct just the selected
  // frame over one nominal period before filters and amplitude shaping.
  function preview(m) {
    const g = canvas(
      'One nominal cycle of the selected frame, including detuning and group controls. Peak normalized.',
      'bipolar bank-cycle'
    )
    const draw = g.trace()
    return live(g, () => {
      const x = data(m),
        f = frame(m),
        n = x.group.length
      const wave = new Float64Array(1025)
      let peak = 1e-8
      const params = {
        partials: x,
        cents: 0,
        pitch: 0,
        tune: val(m, 'tune'),
        stretch: val(m, 'stretch')
      }
      const gain = T.db(val(m, 'gain'))
      for (let i = 0; i < n; i++) {
        const level = f.levels[i] * (x.group[i] ? gain : 1),
          rate = T.bankPitch(params, i) / 1024
        for (let k = 0; k < wave.length; k++)
          wave[k] += level * T.sin(rate * k + f.phases[i] + 0.25)
      }
      for (const sample of wave) peak = Math.max(peak, Math.abs(sample))
      draw(U.curve(1024, (_, t) => 0.5 - (0.46 * wave[Math.round(t * 1024)]) / peak))
    })
  }
  function travel(m) {
    const n = data(m).points.length
    const title = live(
      span('frame-index'),
      (el) => (el.textContent = 'Frame ' + (U.fieldIndex(m) + 1) + ' / ' + n)
    )
    const step = (d) => U.selectFrame(m, M.clamp(U.fieldIndex(m) + d, 0, n - 1))
    const footer = row(
      'field-foot',
      n > 1 && U.icon('Previous frame', 'left', () => step(-1)),
      title,
      n > 1 && U.icon('Next frame', 'right', () => step(1)),
      K.gap(),
      U.fieldControls(m)
    )
    const chart = div('bank-time', n > 1 ? U.fieldTime(m) : preview(m), footer)
    return chart
  }
  const levelCurve = (m) => U.partialCurve(m, 'Level', index, values.Level)
  function curves(m) {
    const lane = (label, plot) => row('partial-lane', span('', label), plot)
    return div(
      'bank-curves',
      lane('Level', levelCurve(m)),
      lane('Phase', U.partialCurve(m, 'Phase', index, values.Phase))
    )
  }

  function bankEditor(m) {
    const x = data(m),
      v = state(m),
      n = x.points.length
    const modes = U.segments(
      'Edit partials',
      n > 1 ? M.bank.modes : M.bank.modes.filter((k) => k !== 'Curves'),
      v.mode,
      (mode) => {
        const rebuild = (v.mode === 'Curves') !== (mode === 'Curves')
        v.mode = mode
        if (rebuild) U.workspace()
        else U.refresh()
      }
    )
    const header = head('bank-toolbar', modes, count(m), K.gap(), group(m))
    const enabled = live(
      short('Move this partial in or out of the group', 'In group', () =>
        U.s.reshape(m, (x) => {
          const i = index(m)
          x.group[i] = 1 - x.group[i]
        })
      ),
      (el) => U.pressed(el, !!data(m).group[index(m)])
    )
    const inspect = row(
      'bank-inspect',
      row('pair partial-index', span('pair-name', 'Partial'), navigator(m)),
      ...Object.keys(values).map((k) => readout(m, k)),
      enabled
    )
    const chart = panel('bank-top', header, v.mode === 'Curves' ? curves(m) : barGraph(m), inspect)
    const controls = U.scanDials(m)
    const tuning = div(
      'bank-tuning',
      U.pair(m, 'pitch', 'Tune', true),
      U.pair(m, 'cents'),
      controls.includes('follow') && U.pair(m, 'root', 'Root', true)
    )
    const scan =
      n > 1
        ? div(
            'bank-scan',
            choice(m, 'clock', { arrows: false }),
            row('rotaries', ...controls.map((k) => knob(m, k)))
          )
        : null
    const sound = row(
      'bank-sound',
      tuning,
      row('rotaries', knob(m, 'stretch')),
      row('rotaries group-dials', knob(m, 'gain'), knob(m, 'tune')),
      row('rotaries', knob(m, 'level'))
    )
    return div('bank-editor', chart, panel('bank-base', travel(m), scan, sound))
  }
  function bankLink(m) {
    const n = data(m).group.length
    const button = short('Edit partials', 'Edit ' + n + ' partials', () => openBank(m))
    if (data(m).points.length > 1) {
      live(button, (el) => {
        const label = 'Partial ' + number(index(m)) + ' / ' + n
        if (el.textContent !== label) el.textContent = label
      })
    }
    return row('bank-link', button, U.tap(m, 'group'))
  }

  function overview(m) {
    const moving = data(m).points.length > 1
    const title = moving ? 'Choose a partial · double-click for detail' : 'Edit partials'
    const spectrum = canvas(title, 'bars')
    const cursor = moving && spectrum.handle('Partial', 'partial-line')
    const line = spectrum.trace()
    const chosen = spectrum.trace('group-level')
    const size = data(m).group.length
    const values = new Float64Array(size * 2)
    function render(t) {
      const { points, group } = data(m)
      T.spectrum(points, t, values)
      const paths = ['', '']
      for (let i = 0; i < size; i++) {
        const h = 92 * Math.sqrt(Math.hypot(values[i * 2], values[i * 2 + 1]))
        paths[group[i]] += 'M' + ((360 * (i + 0.5)) / size).toFixed(2) + ' 98v-' + h.toFixed(2)
      }
      line(paths[0])
      chosen(paths[1])
    }
    const start = () => val(m, 'seek') * 0.01
    live(spectrum, () => {
      render(start())
      if (cursor) cursor((index(m) + 0.5) / size, 0)
    })
    if (!moving) {
      spectrum.onclick = () => openBank(m)
      return spectrum
    }
    U.activePlot(spectrum, m, (i) => render(i?.cursor?.[m.id] ?? start()))
    spectrum.onclick = (e) => {
      const box = spectrum.getBoundingClientRect()
      choose(m, M.clamp(Math.floor((size * (e.clientX - box.left)) / box.width), 0, size - 1))
    }
    spectrum.ondblclick = () => openBank(m)
    return row('partial-overview', spectrum, levelCurve(m))
  }
  Object.assign(U, { openBank, closeBank, bankEditor, bankLink, bankOverview: overview })
})(KNF, KNF.Instruments, KNF.Instruments.UI)
