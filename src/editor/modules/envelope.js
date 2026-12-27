;(function (M, U) {
  'use strict'
  const { canvas, curve, fill, val, param, live, drag, signal } = U
  const T = M.math

  function start(m) {
    const field = U.choice(m, 'clock', { arrows: false })
    field.classList.add('envelope-start')
    field.title =
      'Start at key press or with each destination part · shared controls, onset and hold follow the key'
    return field
  }

  function destinations(m) {
    const targets = new Set()
    for (const link of M.paths(U.s.p, m.id)) {
      const part = U.part(link.to)
      const timing = part?.amp.id === link.to && ['wait', 'length'].includes(link.key)
      targets.add(timing ? null : part)
    }
    return targets
  }

  // one envelope can start at several different times. the compact contour
  // and the time view follow the same sounding parts.
  function track(plot, m, position) {
    const amp = m.kind === 'amp'
    const owner = amp ? U.part(m.id) : null
    const receivers = amp ? null : destinations(m)
    const heads = []
    const show = (i, age, gate, info) => {
      heads[i] ??= plot.handle('Time', 'locator')
      heads[i](position(age, gate, info), 0)
    }
    U.motion(plot, (info) => {
      let count = 0
      if (info?.count) {
        if (amp) {
          const age = U.triggerAge(info, owner)
          if (age >= 0) show(count++, age, info.timing[owner.id].gate, info)
        } else if (!m.clock || !receivers.size) {
          show(count++, info.age, info.gate, info)
        } else {
          for (const part of receivers) {
            if (!part) {
              show(count++, info.age, info.gate, info)
              continue
            }
            const age = U.triggerAge(info, part)
            if (age < 0) continue
            const onset = signal(part.amp, 'wait', info.controls)
            const gate = info.timing[part.id].gate
            show(count++, age - onset, gate == null ? null : gate - onset, info)
          }
        }
      }
      for (let i = count; i < heads.length; i++) heads[i](-1, 0)
    })
  }

  function contour(m) {
    const g = canvas(
      'Drag the attack, decay, sustain or release. Drag the curve to bend it.',
      'envelope'
    )
    const area = g.trace('shade'),
      line = g.trace(),
      ha = g.handle('A'),
      hd = g.handle('D'),
      hr = g.handle('R')
    const point = (k) => param(m, k).fraction()
    const shape = () => ({
      a: 0.025 + 0.24 * point('a'),
      d: 0.085 + 0.28 * point('d'),
      s: 0.925 - 0.85 * point('s'),
      r: 0.055 + 0.22 * point('r'),
      b: val(m, 'curve')
    })
    live(g, () => {
      const { a, d, s, r, b } = shape(),
        end = a + d
      const top = 0.075,
        bottom = 0.925,
        start = Math.max(end + 0.04, 0.68)
      const env = { a, d, s: ((bottom - s) / (bottom - top)) * 100, r, curve: b }
      const level = (x) => bottom - (bottom - top) * T.envelope(env, x, start)
      const decay = curve(64, level, a, end)
      const rel = curve(48, level, start, start + r)
      const path = 'M0 92.5 ' + decay.replace('M', 'L') + rel.replace('M', 'L') + 'L360 92.5'
      line(path)
      area(fill(path))
      ha(a, top)
      hd(end, s)
      hr(start + r, bottom)
    })
    drag(
      g,
      'Shape envelope',
      (q) => {
        const data = shape(),
          { a, d, s, r } = data
        const pivot = Math.max(a + d + 0.04, 0.68)
        const pts = [
          [a, 0.075, 'a'],
          [a + d, s, 'd'],
          [pivot + r, 0.925, 'r']
        ]
        const near = pts
          .map(([x, y, k]) => [Math.hypot((x - q.x) * q.w, (y - q.y) * q.h), k])
          .sort((a, b) => a[0] - b[0])[0]
        return {
          ...data,
          pivot,
          key:
            near[0] < 15 ? near[1] : q.x < a ? 'a' : q.x > pivot ? 'r' : q.x > a + d ? 's' : 'curve'
        }
      },
      (q, start) => {
        const set = (k, x) => U.s.update(m, k, param(m, k).at(x))
        if (start.key === 'a') set('a', (q.x - 0.025) / 0.24)
        if (start.key === 'd') set('d', (q.x - start.a - 0.085) / 0.28)
        if (start.key === 's' || start.key === 'd') set('s', (0.925 - q.y) / 0.85)
        if (start.key === 'r') set('r', (q.x - start.pivot - 0.055) / 0.22)
        if (start.key === 'curve') U.s.update(m, 'curve', start.b - q.dy * 210)
      }
    )

    track(g, m, (age, gate, info) => {
      const { a, d, r } = shape()
      const start = Math.max(a + d + 0.04, 0.68)
      const t = age - signal(m, 'wait', info.controls)
      if (t < 0) return -1
      if (gate != null && age > gate) {
        const progress = (age - gate) / signal(m, 'r', info.controls)
        return progress > 1 ? -1 : start + r * progress
      }
      const attack = signal(m, 'a', info.controls)
      if (t < attack) return (a * t) / attack
      return a + d * M.clamp((t - attack) / signal(m, 'd', info.controls))
    })
    return g
  }
  U.envelope = { start, track, contour }
})(KNF.Instruments, KNF.Instruments.UI)
