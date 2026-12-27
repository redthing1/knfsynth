;(function (K, M, U) {
  'use strict'
  const { div, span, mark, val, param, drag, live, motion, signal, freq, ms, fmt } = U
  const { clamp, math: T } = M
  const ns = 'http://www.w3.org/2000/svg'
  function svg(name, attrs = {}) {
    const n = document.createElementNS(ns, name)
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v)
    return n
  }
  function canvas(title, cls = '') {
    const plot = mark(div('plot ' + cls), title)
    const g = svg('svg', {
      viewBox: '0 0 360 100',
      preserveAspectRatio: 'none',
      'aria-hidden': true
    })
    plot.append(g)
    plot.svg = g
    plot.trace = (cls = 'main-line') => {
      const path = svg('path', { class: cls })
      g.append(path)
      return (d) => path.setAttribute('d', d)
    }
    plot.handle = (label, style = 'node') => {
      const point = span(style)
      plot.append(point)
      point.setAttribute('aria-hidden', 'true')
      if (label) point.dataset.name = label
      return (x, y) => {
        point.style.left = x * 100 + '%'
        point.style.top = y * 100 + '%'
        point.hidden = x < 0 || x > 1 || y < 0 || y > 1
      }
    }
    plot.text = (txt) => {
      let t = plot.querySelector('.legend')
      if (!t) {
        t = span('legend')
        plot.append(t)
      }
      t.textContent = txt
    }
    return plot
  }
  function curve(n, fn, x0 = 0, x1 = 1) {
    let d = ''
    for (let i = 0; i <= n; i++) {
      const x = x0 + ((x1 - x0) * i) / n
      d += (i ? 'L' : 'M') + (360 * x).toFixed(2) + ' ' + (100 * fn(x, i / n)).toFixed(2)
    }
    return d
  }
  const fill = (d) => d + ' L360 102 L0 102Z'
  const active = (n, m, fn) => {
    const owner = U.part(m.id)
    let anim = false
    motion(n, (info, node) => {
      if (!node.isConnected) return
      const visible =
        info?.count &&
        (!owner || info.timing?.[owner.id]) &&
        (!owner?.pad ||
          (info.scope?.slice(0, -1) === owner.pad && (!U.s.local || U.s.local === info.scope)))
      if (!visible && !anim) return
      anim = !!visible
      fn(visible ? info : null)
    })
  }
  function waveform(m) {
    const osc = m.kind === 'osc',
      pulse = m.kind === 'pulse',
      k = osc ? 'skew' : pulse ? 'density' : 'tone'
    const g = canvas(
      osc
        ? 'Drag to change warp'
        : pulse
          ? 'Drag for pulse density and sweep'
          : 'Drag for colour and grain',
      'waveform'
    )
    const draw = g.trace(),
      snap = g.trace('motion-line')
    function path(controls) {
      const settings = { kind: m.kind }
      for (const key of M.fields[m.kind]) settings[key] = signal(m, key, controls)
      const samples = T.waveform(settings, U.audio?.sampleRate || 48000)
      const n = samples.length - 1
      const gain = pulse ? 0.27 : osc ? 0.36 : 0.33
      return curve(n, (t) => clamp(0.5 - gain * samples[Math.round(t * n)], 0.014, 0.986))
    }
    drag(
      g,
      'Shape ' + m.name,
      () => true,
      (q) => {
        U.s.update(m, k, param(m, k).at(q.x))
        if (!osc) U.s.update(m, pulse ? 'bend' : 'grain', 100 * (1 - q.y))
      }
    )
    live(g, () => draw(path()))
    if (M.incoming(U.s.p, m.id).length) {
      active(g, m, (i) => snap(i ? path(i.controls) : ''))
    }
    return g
  }
  const mpos = (m, k) => param(m, k).fraction()
  function filter(m) {
    const g = canvas('Drag horizontally for cutoff, vertically for resonance', 'filter')
    const base = g.trace('base-line'),
      area = g.trace('shade'),
      line = g.trace(),
      point = g.handle()
    const cut = param(m, 'cut'),
      spec = U.s.p
    const ghost = g.trace('other-filter'),
      ladder = m.kind === 'ladder'
    if (ladder) g.title += ' · small-signal curve'
    let other = null
    g.compare = (on) => {
      if (!on) {
        other = null
        ghost('')
        return
      }
      const p = M.copy(spec),
        next = M.lookup(p, m.id)
      M.replace(p, next, ladder ? 'filter' : 'ladder')
      other = { ...next }
      for (const k of Object.keys(M.defs[next.kind])) other[k] = M.read(p, next, k, U.s.scopeFor(m))
      paint(null)
    }
    const targeted = M.incoming(spec, m.id)
    if (targeted.length) U.tint(g, U.get(targeted[0].from))
    function paint(controls, key = 60) {
      const rate = U.audio?.sampleRate || 48000
      const ports = {
        cut: signal(m, 'cut', controls),
        q: signal(m, 'q', controls),
        on: 1,
        mix: signal(m, 'mix', controls),
        key: signal(m, 'key', controls)
      }
      const model = { kind: m.kind, ...ports, trim: signal(m, 'trim', controls) }
      if (ladder) {
        model.poles = val(m, 'poles')
        model.bass = signal(m, 'bass', controls)
      } else model.type = val(m, 'type')
      const f = T.cutoff(model, key, rate)
      const response = (state) =>
        curve(148, (t) => {
          const [re, im] = T.transfer(state, 20 * 1000 ** t, key, rate)
          return clamp(0.4 - 0.31 * Math.log10(Math.max(0.001, Math.hypot(re, im))), 0.06, 0.94)
        })
      const path = response(model)
      if (other) ghost(response({ ...other, ...ports }))
      if (controls) base(g.saved)
      else {
        g.saved = path
        base('')
      }
      line(path)
      area(fill(path))
      point(cut.fraction(), 0.91 - 0.82 * mpos(m, 'q'))
      g.text(freq(f))
    }
    drag(
      g,
      'Shape filter',
      () => true,
      (q) => {
        U.s.update(m, 'cut', cut.at(q.x))
        U.s.update(m, 'q', (100 * (0.91 - q.y)) / 0.82)
      }
    )
    live(g, () => paint(null))
    active(g, m, (i) => {
      if (targeted.length || val(m, 'key'))
        paint(i?.controls, i?.timing?.[U.part(m.id)?.id]?.pitch ?? 60)
    })
    return g
  }
  function bars(m) {
    const harmonic = m.kind === 'wave',
      count = harmonic ? M.limits.harmonics : M.limits.modes
    const g = canvas(
      harmonic
        ? 'Draw partials in the chosen frame. Split sets the first high harmonic.'
        : 'Drag to tune the strength of each mode.',
      'bars'
    )
    const bars = Array.from({ length: count }, (_, i) => {
      const x = (360 * (i + 0.1)) / count,
        width = (360 * 0.8) / count
      const seg = svg('rect', { x, width, class: 'column' }),
        dot = svg('path', { class: 'bar-end', d: 'M' + x + ' 0h' + width })
      g.svg.append(seg, dot)
      return { seg, dot }
    })
    const marker = harmonic ? g.trace('split-line') : null
    const key = harmonic ? 'frames' : 'modes'
    function draw(controls) {
      const frame = harmonic ? U.frame(m) : 0,
        split = harmonic ? val(m, 'split') - 1 : 0
      const material = val(m, key)
      const settings = { [key]: material }
      for (const k of harmonic ? ['morph', 'tilt', 'odd', 'top', 'low'] : ['position'])
        settings[k] = signal(m, k, controls)
      const levels = harmonic ? T.levels(settings) : material
      for (let i = 0; i < count; i++) {
        const { seg, dot } = bars[i]
        const level = harmonic
          ? levels[i] * (i >= split ? settings.top : settings.low) * 0.01
          : T.modeLevel(levels[i], i, settings.position)
        if (!controls) {
          const v = harmonic ? material[frame === 1 ? 1 : 0][i] : material[i]
          const h = 2 + Math.sqrt(v) * 91
          seg.setAttribute('height', h)
          seg.setAttribute('y', 97 - h)
          seg.classList.toggle('upper', harmonic && i >= split)
          seg.classList.toggle(
            'silenced',
            harmonic && (i >= split ? settings.top : settings.low) === 0
          )
        }
        dot.setAttribute('transform', 'translate(0 ' + (96 - 93 * Math.sqrt(clamp(level))) + ')')
      }
      if (marker) marker('M' + (split * 360) / count + ' 2v96')
    }
    live(g, () => draw())
    if (
      M.incoming(U.s.p, m.id).some((r) =>
        ['morph', 'tilt', 'odd', 'top', 'low', 'position'].includes(r.key)
      )
    )
      active(g, m, (i) => draw(i?.controls))
    drag(
      g,
      harmonic ? 'Draw spectrum' : 'Shape resonator',
      () => ({ i: -1, y: 0 }),
      (q, state) => {
        const i = clamp(Math.floor(q.x * count), 0, count - 1)
        if (harmonic && U.frame(m) === 2) {
          U.s.update(m, 'split', i + 1)
          return
        }
        const y = clamp((0.95 - q.y) / 0.91) ** 2
        U.s.reshape(m, (data) => {
          const a = harmonic ? data[U.frame(m)] : data
          for (let j = state.i < 0 ? i : state.i; j !== i; j += Math.sign(i - state.i))
            a[j] = clamp(state.y + ((y - state.y) * (j - state.i)) / (i - state.i))
          a[i] = y
        })
        state.i = i
        state.y = y
        U.read((harmonic ? 'Harmonic ' : 'Mode ') + (i + 1), fmt(y * 100) + '%')
      }
    )
    return g
  }
  function lfo(m) {
    const g = canvas('Drag to move phase and skew', 'bipolar')
    const line = g.trace(),
      cursor = g.handle('Phase', 'locator')
    cursor(-1, 0)
    live(g, () => line(curve(280, (t) => 0.5 - 0.41 * T.lfo(m, t))))
    active(g, m, (i) => {
      cursor(i?.cursor?.[m.id] ?? -1, 0)
    })
    drag(
      g,
      'Phase and skew',
      () => ({ phase: m.phase, bend: m.bend }),
      (q, v) => {
        U.s.update(m, 'phase', v.phase - q.dx * 100)
        U.s.update(m, 'bend', v.bend - q.dy * 140)
      }
    )
    return g
  }
  function mapping(m) {
    const g = canvas('Drag the ends or bend the line · Shift-drag to move the range', 'mapping')
    const grid = g.trace('gate-line')
    const line = g.trace()
    const start = g.handle('Start'),
      end = g.handle('End')
    const cursor = g.handle('Playing', 'locator')
    cursor(-1, 0)
    const span = 0.92
    const where = (value) => 0.04 + span * clamp(value / 127)
    const domain = (x) => (127 * (x - 0.04)) / span
    live(g, () => {
      let ticks = ''
      for (let i = 0; i <= 127; i += m.input ? 16 : 12) {
        ticks += 'M' + where(i) * 360 + ' 0v100'
      }
      grid(ticks)

      const a = where(m.start),
        b = where(m.end)
      const height = (x) => 0.9 - 0.8 * T.mapValue(m, domain(x))
      const lo = Math.min(a, b),
        hi = Math.max(a, b)
      const left = 'M0 ' + height(0) * 100 + 'H' + lo * 360
      const ramp = a === b ? 'V' + height(1) * 100 : curve(96, height, lo, hi)
      line(left + ramp + 'H360')
      start(a, 0.9)
      end(b, 0.1)
    })
    active(g, m, (i) => {
      const x = i && [i.pitch, i.velocity, i.x.pressure * 127][m.input]
      cursor(x == null ? -1 : where(x), 0)
    })
    drag(
      g,
      'Map response',
      (q) => {
        const key = q.ev.shiftKey ? 'move' : q.y < 0.3 ? 'end' : q.y > 0.7 ? 'start' : 'curve'
        return { key, start: m.start, end: m.end, curve: m.curve }
      },
      (q, v) => {
        const set = (key, x) => U.s.update(m, key, x)
        if (v.key === 'curve') set('curve', v.curve - 180 * q.dy)
        else if (v.key === 'move') {
          const dx = clamp(
            Math.round((127 * q.dx) / span),
            -Math.min(v.start, v.end),
            127 - Math.max(v.start, v.end)
          )
          set('start', v.start + dx)
          set('end', v.end + dx)
        } else set(v.key, Math.round(domain(q.x)))
      }
    )
    return g
  }
  function transfer(m) {
    const g = canvas('Drag to change input and mix', 'bipolar')
    const line = g.trace()
    live(g, () =>
      line(
        curve(258, (t) => 0.5 - 0.39 * T.drive(val(m, 'type'), (t * 2 - 1) * T.db(val(m, 'drive'))))
      )
    )
    drag(
      g,
      'Drive and mix',
      () => true,
      (q) => {
        U.s.update(m, 'drive', q.x * 36)
        U.s.update(m, 'mix', 100 * (1 - q.y))
      }
    )
    return g
  }
  function delayPlot(m) {
    const g = canvas('Drag to set echo time and feedback', 'echo')
    const trace = g.trace('delay-line'),
      other = g.trace('delay-line dim')
    const make = (seconds, f, y) =>
      Array.from({ length: 12 }, (_, i) => {
        const x = seconds * 180 * (i + 1)
        return 'M' + x + ' 50v' + y * 45 * f ** i
      }).join('')
    live(g, () => {
      const [left, right, feedback] = T.echo(m)
      trace(make(left, feedback, -1))
      other(make(right, feedback, 1))
      g.text(ms(m.time))
    })
    drag(
      g,
      'Delay and feedback',
      () => true,
      (q) => {
        U.s.update(m, 'time', q.x * 2000)
        U.s.update(m, 'feedback', 100 * (1 - q.y))
      }
    )
    return g
  }
  function chart(m) {
    return {
      bank: U.bankOverview,
      take: U.recording,
      osc: waveform,
      noise: waveform,
      pulse: waveform,
      filter,
      ladder: filter,
      wave: bars,
      body: bars,
      drive: transfer,
      amp: U.envelope.contour,
      env: U.envelope.contour,
      lfo,
      map: mapping,
      echo: delayPlot
    }[m.kind](m)
  }
  Object.assign(U, { activePlot: active, chart, canvas, curve, fill, svg })
})(KNF, KNF.Instruments, KNF.Instruments.UI)
