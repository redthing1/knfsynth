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
    chart
  } = U
  const shapeNames = ['sine', 'triangle', 'saw', 'square', 'bend']
  function shapes(m) {
    const p = param(m, 'shape')
    // The catalog describes the choices once. Fabric can show their glyphs.
    p.options.forEach((opt, i) => {
      opt.icon = shapeNames[i]
      opt.text = ''
    })
    const choices = U.choice(m, 'shape', { group: true, style: 'shapes' })
    U.$$('[role=radio]', choices).forEach((b, i) => (b.title = p.options[i].name))
    return choices
  }
  function pair(m, k, label, steps = false) {
    return row(
      'pair',
      span('pair-name', label || param(m, k).name),
      K.gap(),
      number(m, k, { arrows: steps })
    )
  }
  function keys(m) {
    return ['a', 'd', 's', 'r'].map((k) => fader(m, k, { caption: k.toUpperCase(), length: 48 }))
  }
  const ioNames = ['PM', 'FM', 'Sync', 'Ring']
  function io(m) {
    const b = part(m.id)
    if (b.sources.length < 2 || !M.canDrive(m)) return null
    if (!U.feed(m).length) return null
    const text = () => (m.to ? ioNames[val(m, 'link')] + ' → ' + get(m.to).name : 'Mix')
    const btn = menu('Oscillator routing', () => U.feed(m), text(), 'key feed')
    live(btn, (n) => {
      n.textContent = text()
      n.title = 'Audio routing · ' + text()
    })
    return btn
  }
  function frameSwitch(m) {
    const labels = ['A', 'B', 'Split']
    const s = U.segments('Edit spectrum', labels, labels[U.frame(m)], (label, i) => {
      U.v.frames[m.id] = i
      U.refresh()
    })
    for (const [i, b] of U.$$('[role=radio]', s).entries())
      b.title =
        i === 2 ? 'Drag in the graph to set the first harmonic sent' : 'Draw spectrum ' + labels[i]
    return s
  }
  function drawingLink(n, m) {
    const shape = M.shapes[m.kind],
      s = U.s
    if (!shape || !s.applies(m)) return
    const { key, name } = shape
    if (s.local)
      n.append(
        live(
          icon(
            'Return ' + name + ' to shared drawing',
            'links',
            () => s.clearLocal(m, key),
            'icon drawing'
          ),
          (b) => {
            b.hidden = !s.has(m, key)
          }
        )
      )
    else {
      const hit = ['A', 'B'].filter((x) => s.has(m, key, s.pad + x))
      const titles = hit.map((t) => s.padData[t === 'A' ? 'main' : 'alt'])
      if (hit.length)
        n.append(
          short(
            titles.join(' & ') + ' has a separate ' + name + ' drawing',
            titles.map((t) => t[0]).join(''),
            () => U.selectStroke(hit[0]),
            'flat drawing'
          )
        )
    }
  }
  function cap(m, big) {
    const b = part(m.id),
      title = m.name
    let type = M.synths.includes(m.kind) ? M.synths : M.effects.includes(m.kind) ? M.effects : null
    const options = () =>
      type.map((k) =>
        cmd(
          M.labels[k],
          () => U.switchType(m, k),
          m.kind === k ? 'check' : m.variants?.[k] ? 'clock' : ''
        )
      )
    const label = type
      ? menu(
          'Exchange ' + title,
          () => (b ? U.scoped(options(), false) : options()),
          title,
          'flat node-title'
        )
      : U.button(title, () => U.highlight(m.id), 'flat node-title')
    if (type) label.append(K.icon('down'))
    if (title !== M.labels[m.kind])
      label.title = title + ' · ' + M.labels[m.kind] + ' · choose engine'
    const n = head('module-title', power(m), label)
    if ((U.layout === 'Desk' || U.v.together) && b) {
      const home = short(
        'See ' + b.name + ' in Rack',
        b.name,
        () => {
          U.setView('Rack')
          U.open(m.id)
        },
        'flat parent'
      )
      n.insertBefore(home, label)
    }
    n.append(K.gap())
    drawingLink(n, m)
    if (M.synths.includes(m.kind)) {
      const sel = io(m)
      if (sel) n.append(sel)
    }
    if (m.kind === 'amp') n.append(choice(m, 'gate', { arrows: false }))
    if (
      m.kind === 'field' ||
      m.kind === 'take' ||
      (m.kind === 'bank' && val(m, 'partials').points.length > 1)
    )
      n.append(choice(m, 'clock', { arrows: false }))
    if (m.kind === 'ladder') n.append(choice(m, 'poles', { arrows: false }))
    if (['filter', 'body', 'drive'].includes(m.kind))
      n.append(choice(m, m.kind === 'body' ? 'mode' : 'type', { arrows: false }))
    n.append(U.tap(m))
    if (!U.v.together && (U.layout === 'Rack' || U.layout === 'Ranges')) {
      const more = short(
        big ? 'Compact ' + m.name : 'Expand ' + m.name,
        big ? '−' : '↗',
        () => U.zoomModule(m),
        'flat zoom'
      )
      more.dataset.zoom = m.id
      n.append(more)
    }
    n.append(
      pinButton(m),
      menu(title + ' options', () => U.moduleActions(m), '', 'plain')
    )
    return n
  }
  function pinButton(m) {
    const keep = icon('Keep ' + m.name + ' on Desk', U.glyph('pin'), () => U.pin(m.id), 'icon pin')
    keep.dataset.keep = m.id
    return keep
  }
  function filterControls(m, big) {
    const ladder = m.kind === 'ladder'
    const fields = ladder ? [pair(m, 'push'), pair(m, 'bass')] : []
    if (ladder) {
      const label = U.$('.pair-name', fields[0])
      label.title = 'Peak attenuation in the ladder · 0–24 dB'
      label.classList.add('pre-gain')
      const meter = span('saturation')
      label.append(meter)
      U.motion(label, (info) => {
        meter.style.width = M.clamp((info.loss?.[m.id] || 0) / 24) * 100 + '%'
      })
    }
    if (!big) return fields
    const mode = U.segments('Filter engine', ['SVF', 'Ladder'], ladder ? 'Ladder' : 'SVF', (_, i) =>
      U.switchType(m, M.filterEngines[i])
    )
    const btn = U.$$('[role=radio]', mode)[ladder ? 0 : 1]
    btn.title = 'Preview response · click to exchange both strokes'
    if (!U.s.kit) btn.title = 'Preview response · click to exchange filter'
    for (const event of ['pointerenter', 'pointerleave', 'focus', 'blur'])
      btn.addEventListener(event, () => {
        mode
          .closest('.module')
          ?.querySelector('.plot')
          ?.compare?.(['pointerenter', 'focus'].includes(event))
      })
    return [mode, pair(m, 'trim'), ...fields]
  }
  function lines(m, big) {
    switch (m.kind) {
      case 'osc':
        return big
          ? [
              shapes(m),
              pair(m, 'pitch', 'Tune', true),
              pair(m, 'ratio', null),
              pair(m, 'cents', 'Fine')
            ]
          : [pair(m, 'pitch', 'Tune', true), pair(m, 'ratio')]
      case 'wave':
        return [
          frameSwitch(m),
          row('split-row', U.tap(m, 'high'), pair(m, 'split', 'Split', big)),
          ...(big ? [pair(m, 'pitch', 'Tune', true), pair(m, 'cents')] : [])
        ]
      case 'bank':
        return big
          ? [
              pair(m, 'pitch', 'Tune', true),
              pair(m, 'cents'),
              ...(U.scanDials(m).includes('follow') ? [pair(m, 'root', 'Root', true)] : [])
            ]
          : []
      case 'take':
        return big
          ? [
              pair(m, 'root', 'Root', true),
              pair(m, 'pitch', 'Tune', true),
              pair(m, 'cents'),
              pair(m, 'track')
            ]
          : [pair(m, 'pitch', 'Tune', true), pair(m, 'track')]
      case 'noise':
        return [choice(m, 'color', { arrows: false }), pair(m, 'seed', 'Seed', true)]
      case 'pulse':
        return [
          pair(m, 'pitch', 'Tune', true),
          pair(m, 'motion'),
          ...(big ? [pair(m, 'cents')] : [])
        ]
      case 'filter':
      case 'ladder':
        return filterControls(m, big)
      case 'amp':
        return big ? [pair(m, 'length', 'Hold'), pair(m, 'curve', 'Bend')] : []
      case 'echo':
        return [pair(m, 'spread', 'Offset'), pair(m, 'level', 'Return')]
      default:
        return []
    }
  }
  function dials(m, big) {
    const gain = m.to ? 'depth' : 'level',
      lvl = m.to ? 'Depth' : 'Level'
    switch (m.kind) {
      case 'amp':
        return ['wait', 'level', 'pan', 'send']
      case 'osc':
        return big
          ? [
              'skew',
              'sub',
              'phase',
              'width',
              ...(m.to ? ['depth'] : []),
              ['level', m.to ? 'Direct' : 'Level']
            ]
          : ['skew', 'sub', m.to ? ['level', 'Direct'] : 'width', [gain, lvl]]
      case 'wave':
        return big
          ? [
              'morph',
              'tilt',
              'odd',
              'low',
              'top',
              'high',
              ...(m.to ? ['depth'] : []),
              ['level', m.to ? 'Direct' : 'Level']
            ]
          : ['morph', 'tilt', 'high', [gain, lvl]]
      case 'bank': {
        const scan = U.scanDials(m, big)
        if (big) scan.push('stretch')
        else if (!scan.length) scan.push('pitch')
        return [...scan, 'gain', 'tune', 'level']
      }
      case 'take':
        return ['start', 'end', 'fade', 'level']
      case 'noise':
        return ['tone', 'grain', 'level']
      case 'field':
        return [...U.scanDials(m, big), 'tilt', 'shift', ...(big ? ['focus', 'key'] : []), 'level']
      case 'pulse':
        return big
          ? [
              'density',
              'bend',
              'bite',
              'core',
              'detail',
              'drift',
              ...(m.to ? ['depth'] : []),
              ['level', m.to ? 'Direct' : 'Level']
            ]
          : ['density', 'bend', 'bite', [gain, lvl]]
      case 'filter':
      case 'ladder':
        return ['cut', 'q', 'key', 'mix']
      case 'body':
        return big
          ? ['tune', 'decay', 'damp', 'position', 'stretch', 'key', 'mix']
          : ['tune', 'decay', 'damp', 'mix']
      case 'drive':
        return ['drive', 'tone', 'trim', 'mix']
      case 'echo':
        return ['time', 'feedback', 'tone', 'width']
    }
  }
  function modulePanel(m, big = false) {
    const card = panel(
      'module ' + m.kind + (big ? ' large' : '') + (M.synths.includes(m.kind) ? ' dotted' : ''),
      cap(m, big)
    )
    card.dataset.module = m.id
    const graphBlock = m.kind === 'field' ? null : div('display', chart(m)),
      columns = lines(m, big)
    if (m.kind === 'bank') graphBlock.append(U.bankLink(m))
    if (m.kind === 'take') graphBlock.append(U.takeChooser(m))
    if (m.kind === 'osc' && !big) graphBlock.append(shapes(m))
    const mid = graphBlock ? row('module-content', graphBlock) : U.fieldDisplay(m, big)
    if (m.kind === 'amp') mid.append(row('adsr', keys(m)))
    if (columns.length) mid.append(div('parameters', ...columns))
    if (big && ['wave', 'pulse'].includes(m.kind))
      graphBlock.append(row('fine-controls', pair(m, 'phase'), pair(m, 'width')))
    const bottom = row(
      'rotaries',
      dials(m, big).map((item) => {
        let [key, caption] = typeof item === 'string' ? [item] : item
        return knob(m, key, caption)
      })
    )
    card.append(mid, bottom)
    live(card, (n) => n.classList.toggle('bypassed', !val(m, 'on')))
    return card
  }
  function busPanel() {
    const p = U.s.p
    const card = panel(
      'module final inset',
      head('module-title', 'Output', K.gap(), number(p.main, 'tune'), pinButton(p.main))
    )
    card.dataset.module = p.main.id
    const plot = U.canvas('Live output waveform', 'bipolar scope')
    const trace = plot.trace()
    U.motion(plot, (msg) => {
      const a = U.audio.scope
      trace(
        !msg || msg.peak < 0.0001
          ? 'M0 50H360'
          : U.curve(360, (t) => 0.5 - M.clamp(a[Math.floor(t * 1023)] * 1.4, -0.48, 0.48))
      )
    })
    trace('M0 50H360')
    card.append(
      row('module-content', div('display', plot)),
      row('rotaries', knob(p.main, 'stereo'), knob(p.main, 'level'))
    )
    return card
  }
  const glyphs = {
    headphones: 'M2 14v-4a8 8 0 1 1 16 0v4M2 11h4v6H3a1 1 0 0 1-1-1zM18 11h-4v6h3a1 1 0 0 0 1-1z',
    pin: 'M6 2h8m-7 1 .5 5L4 12h12l-3.5-4 .5-5M10 12v6',
    save: 'M10 2v10M6 8l4 4 4-4M3 12v5h14v-5',
    spacer: 'M3 3v14M17 3v14M10 4v12M6 7l4-4 4 4',
    file: 'M2 5h6l2 2h8v10H2ZM3 10h14',
    stop: 'M4 4H16V16H4Z',
    help: 'M6 7a4 4 0 1 1 6.4 3.2Q10 11.6 10 13m0 3v.4',
    prev: 'M12 4 6 10l6 6',
    next: 'M8 4l6 6-6 6',
    open: 'M4 12v4h4M16 8V4h-4M5 15 15 5',
    loop: 'M3 8Q3 4 7 4h9M13 1l3 3-3 3M17 12q0 4-4 4H4m3 3-3-3 3-3',
    flip: 'M9 3v14M6 5 1 15h5zM13 15h5V5z',
    plus: 'M4 10h12M10 4v12',
    matrix: 'M3 4h14M3 10h14M3 16h14M7 2v4M13 8v4M9 14v4'
  }
  function glyph(name) {
    return () => {
      const svg = U.svg('svg', { viewBox: '0 0 20 20', class: 'kf-icon', 'aria-hidden': true })
      svg.append(
        U.svg('path', {
          d: glyphs[name],
          stroke: 'currentColor',
          'stroke-width': 1.85,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          fill: name === 'stop' ? 'currentColor' : 'none'
        })
      )
      return svg
    }
  }
  Object.assign(U, { modulePanel, busPanel, slides: keys, pair, glyph, ioNames, drawingLink })
})(KNF, KNF.Instruments, KNF.Instruments.UI)
