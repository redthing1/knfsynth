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
    menu,
    cmd,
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
    canvas,
    curve,
    drag,
    ms
  } = U
  const ranges = [60, 125, 250, 500, 1000, 2000, 4000, 8000]
  function timeToolbar() {
    const v = U.v
    return row(
      'time-toolbar',
      pressed(
        short('Include modulation envelopes', 'Envelopes', () => {
          v.showMod = !v.showMod
          U.workspace()
        }),
        v.showMod
      ),
      menu(
        'Preview key length',
        () =>
          [60, 120, 250, 500, 1000, 2000, 3000, 4000].map((x) =>
            cmd(ms(x), () => {
              v.hold = x
              U.workspace()
            })
          ),
        'Gate ' + ms(v.hold)
      ),
      menu(
        'Visible time',
        () =>
          ranges.map((x) =>
            cmd(ms(x), () => {
              v.zoom = x
              U.workspace()
            })
          ),
        'Range ' + ms(v.zoom)
      )
    )
  }
  function axis() {
    const scale = div('ruler')
    for (let i = 0; i <= 8; i++) {
      const t = span('tick', i === 0 ? '0' : ms((U.v.zoom * i) / 8))
      t.style.left = i * 12.5 + '%'
      scale.append(t)
    }
    return row(
      'time-row axis',
      span('timeline-name', 'At trigger'),
      scale,
      span('time-values', 'Amplitude envelope')
    )
  }
  function events(m, scope) {
    const r = (k) => M.read(U.s.p, m, k, scope)
    const a = r('a'),
      d = r('d'),
      s = r('s'),
      wait = r('wait'),
      release = r('r')
    const gate = m.kind === 'amp' ? M.math.gate(r('length'), r('gate'), U.v.hold, wait) : U.v.hold
    return { a, d, s, wait, r: release, curve: r('curve'), gate }
  }
  function pointing(m) {
    const points = events(m, U.s.scopeFor(m))
    const { wait, a, d, s, r, gate } = points
    const cv = (x) => x / U.v.zoom
    return {
      delay: [cv(wait), 0.91],
      a: [cv(wait + a), 0.09],
      d: [cv(wait + a + d), 0.91 - s * 0.0082],
      r: [cv(gate + r), 0.91]
    }
  }
  function track(m, b) {
    const s = U.s,
      v = U.v,
      n = canvas('Move the start, reshape the handles or drag between them', 'time-graph')
    const ref = n.trace('base-line'),
      area = n.trace('shade'),
      line = n.trace(),
      gateLine = n.trace('gate-line')
    const handles = ['delay', 'a', 'd', 'r'].map((k) => [k, n.handle(k, 'node ' + k)])
    const path = (points) => {
      // Include the exact onset, peak and gate even for subpixel attacks.
      const { wait, a, d, gate, r } = points,
        axis = U.v.zoom
      const times = [0, wait, wait + a, wait + a + d, gate, gate + r, axis]
        .filter((t) => t <= axis)
        .sort((a, b) => a - b)
      let dstr = ''
      for (let i = 1; i < times.length; i++) {
        const t0 = times[i - 1],
          t1 = times[i]
        if (t0 === t1) continue
        const seg = curve(
          88,
          (x) => 0.91 - 0.82 * M.math.envelope(points, x * axis, gate),
          t0 / axis,
          t1 / axis
        )
        dstr += dstr ? seg.replace('M', 'L') : seg
      }
      return dstr
    }
    live(n, () => {
      const settings = events(m, s.scopeFor(m)),
        points = pointing(m),
        d = path(settings)
      const x = (settings.gate / U.v.zoom) * 360
      gateLine(x < 360 ? 'M' + x + ' 0v100' : '')
      line(d)
      area(U.fill(d))
      ref(s.scopeFor(m) ? path(events(m, '')) : '')
      for (const [key, place] of handles) {
        const [x, y] = points[key]
        const hidden =
          (key === 'r' &&
            settings.s === 0 &&
            settings.wait + settings.a + settings.d < settings.gate) ||
          (['a', 'd'].includes(key) && x * U.v.zoom > settings.gate)
        place(hidden ? -1 : x, y)
      }
    })
    U.envelope.track(n, m, (age) => age / U.v.zoom)
    drag(
      n,
      'Time · ' + (b?.name || m.name),
      (q) => {
        const p = pointing(m),
          original = events(m, s.scopeFor(m))
        const decayEnd = original.wait + original.a + original.d
        const candidates = Object.entries(p).filter(
          ([k, [a]]) =>
            a <= 1 &&
            (k === 'r'
              ? original.s > 0 || decayEnd >= original.gate
              : k === 'delay' || a * v.zoom <= original.gate)
        )
        const near = candidates
          .map(([k, [x, y]]) => [Math.hypot((x - q.x) * q.w, (y - q.y) * q.h), k])
          .sort((a, b) => a[0] - b[0])[0]
        return { p, original, k: near?.[0] <= 14 ? near[1] : 'delay' }
      },
      (q, { original, k }) => {
        const scale = q.ev.shiftKey ? 0.1 : 1
        const dx = q.dx * scale * v.zoom
        const key = k === 'delay' ? 'wait' : k
        s.update(m, key, original[key] + dx)
        if (k === 'd') s.update(m, 's', original.s - (q.dy * scale) / 0.0082)
        U.read((b?.name || m.name) + ' · ' + param(m, key).name, ms(val(m, key)))
      }
    )
    return n
  }
  function timeRow(m, b) {
    const mod = m.kind === 'env'
    const name = mod
      ? U.source(m)
      : short(
          'Open ' + b.name + ' in Desk',
          b.name,
          () => {
            U.setView('Desk')
            U.open(m.id)
          },
          'flat'
        )
    const title = mod
      ? div('timeline-name time-env', row('', power(m), name), U.envelope.start(m))
      : row('timeline-name', power(b), name, K.gap(), U.solo(b))
    const fields = row(
      'time-values',
      ...['wait', 'a', 'd', 's', 'r'].map((k) =>
        div(
          'time-value',
          span('', k === 'wait' ? 'Start' : k.toUpperCase()),
          number(m, k, { format: (v) => (k === 's' ? fmtP(v) : ms(v)) })
        )
      )
    )
    const r = panel('time-row', title, track(m, b), fields)
    r.dataset.module = m.id
    if (mod) U.tint(r, m)
    return r
  }
  const fmtP = (v) => Math.round(v) + '%'
  // An unlooped noise field has a natural position under its amplitude
  // envelope. Frame positions and the original frequency editor share data.
  function fieldRow(m, b) {
    const name = short(
      'Edit the bands in ' + b.name,
      m.name,
      () => {
        if (m.kind === 'bank') return U.openBank(m)
        U.setView('Desk')
        U.open(m.id)
      },
      'flat'
    )
    const title = row('timeline-name', power(m), name, K.gap(), U.tap(m))
    const map = U.fieldTime(m)
    const area = live(div('field-clip', map), (n) => {
      const scale = 100 / U.v.zoom,
        width = val(m, 'time') * scale
      const wait = val(b.amp, 'wait') * scale,
        start = val(m, 'seek') * 0.01
      n.style.clipPath = 'inset(0 0 0 ' + wait + '%)'
      map.style.left = wait - start * width + '%'
      map.style.width = width + '%'
    })
    const edit = row('time-values field-foot', U.pair(m, 'time'), U.fieldControls(m))
    const r = panel('time-row field-row', title, area, edit)
    r.dataset.module = m.id
    return r
  }
  const rows = (b) => [
    timeRow(b.amp, b),
    ...b.sources
      .filter(
        (m) =>
          (m.kind === 'field' || (m.kind === 'bank' && val(m, 'partials').points.length > 1)) &&
          val(m, 'clock') === 0
      )
      .map((m) => fieldRow(m, b))
  ]
  function timeline() {
    const s = U.s,
      down = s.group.filter((b) => !val(b.amp, 'gate')),
      up = s.group.filter((b) => val(b.amp, 'gate'))
    const block = div('timeline', axis(), ...down.flatMap(rows))
    if (up.length) block.append(head('time-sub', 'On release'), ...up.flatMap(rows))
    if (U.v.showMod) {
      const envs = s.p.mods.filter((m) => {
        if (m.kind !== 'env') return false
        const uses = M.paths(s.p, m.id)
        return !uses.length || uses.some((l) => !part(l.to)?.pad || part(l.to).pad === s.pad)
      })
      if (envs.length) block.append(head('time-sub', 'Modulation'), ...envs.map((m) => timeRow(m)))
    }
    const add = row(
      'time-sub',
      menu('Add parallel part', U.partMenu, '+ Part'),
      short('Add a modulation envelope', '+ Envelope', () => {
        U.v.showMod = true
        U.addMod('env')
      })
    )
    block.append(add)
    return block
  }
  Object.assign(U, { timeline, timeToolbar })
})(KNF, KNF.Instruments, KNF.Instruments.UI)
