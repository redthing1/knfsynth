;(function (K, M, U) {
  'use strict'
  const { div, span, row, head, short, midi, icon, pressed } = U

  function address(m) {
    return m.kind === 'pad' ? m.name + ' · ' + midi(m.key) : m.name
  }

  function assignment(seq, route, redraw) {
    const { source, targets, to } = route
    const button = U.menu(
      'Assign ' + source.name,
      () => [
        ...targets.map((m) => U.cmd(address(m), () => choose(m))),
        U.cmd('Skip', () => choose(null))
      ],
      span('borrow-name', to ? address(to) : to === null ? 'Skip' : 'Assign…')
    )
    button.append(K.icon('down'))
    button.classList.toggle('unassigned', to === undefined)

    function choose(next) {
      route.to = next
      redraw(source.id)
    }

    button.dataset.assign = source.id
    const label = span('borrow-name', address(source))
    label.title = label.textContent
    return div(
      'try-route',
      label,
      U.phrase.strikes(seq, source),
      span('try-count', String(route.count)),
      K.icon('right'),
      button
    )
  }

  function trySound() {
    const { s, audio } = U
    const wasPlaying = U.playing
    const source = s.p
    const seq = source.seq
    if (!seq.events.length) return U.say('Add notes in Pattern first')
    if ([...s.state.takes.values()].some((t) => t.recording))
      return U.say('Finish MIDI capture first')

    const title = 'Try sounds'
    const browser = U.sounds.picker(select, () => play.focus())
    const bar = head('borrow-bar')
    const details = div('try-content')
    const status = span('borrow-map')
    const skip = short('Skip unassigned rows', 'Skip unassigned', skipMissing, 'flat')
    const play = U.button('Play pattern', toggle)
    const original = short('Compare with original', 'Original', compare)
    const use = U.button('Use on ' + (s.active ? 'B' : 'A'), accept)
    const cancel = U.button('Cancel', () => dialog.close())
    const body = U.panel(
      'borrow try-sound',
      head(
        '',
        title,
        K.gap(),
        span('borrow-target', source.name + ' · ' + seq.steps + ' steps · ' + seq.bpm + ' bpm'),
        icon('Close', 'close', () => dialog.close())
      ),
      div('borrow-body', browser.node, div('borrow-content', bar, details)),
      row('borrow-actions', status, K.gap(), skip, play, original, cancel, use)
    )
    const dialog = U.dialog(title, body)
    const release = U.ownAudition(cancelPreview)
    const assignments = new Map()
    let file, entry, patch, fit, result
    let closed = false,
      started = wasPlaying,
      comparing = false,
      shift = 0

    function playback() {
      pressed(play, U.playing)
      play.replaceChildren(
        K.icon(U.playing ? U.glyph('stop') : 'right'),
        U.playing ? 'Stop' : 'Play'
      )
      U.mark(play, (U.playing ? 'Stop' : 'Play') + ' pattern · Space')
    }

    function toggle() {
      started = true
      U.setLoop(!U.playing)
      playback()
    }

    function changed() {
      return patch !== source || !!shift || fit.rows.some((r) => r.source !== r.to)
    }

    function hear() {
      const candidate = result && changed() ? result.patch : null
      original.disabled = !candidate
      use.disabled =
        !candidate || comparing || !!result.missing.length || !candidate.seq.events.length
      pressed(original, comparing && !!candidate)
      audio.audition(comparing ? null : candidate, true)
      if (candidate?.seq.events.length && !started) toggle()
    }

    function compare() {
      comparing = !comparing
      hear()
    }

    function cancelPreview() {
      if (closed) return
      closed = true
      release()
      if (s === U.s) {
        audio.audition(null)
        if (U.playing !== wasPlaying) U.setLoop(wasPlaying)
      }
      if (dialog.open) dialog.close()
    }

    function accept() {
      if (closed || use.disabled || !result) return
      try {
        if (patch === source)
          s.arrange('Change pattern', (p) => {
            p.seq = result.patch.seq
          })
        else s.useSound(result.patch)
        closed = true
        release()
        dialog.close()
      } catch (error) {
        report(error.message, true)
      }
    }

    function report(message, error = false) {
      status.textContent = status.title = message
      status.classList.toggle('error', error)
    }

    function octave() {
      const keys = seq.events.map((e) => e.key + shift)
      const { min, max } = M.defs.event.key
      const down = icon('One octave down', 'minus', () => move(-12))
      const up = icon('One octave up', 'plus', () => move(12))
      down.disabled = Math.min(...keys) - 12 < min
      up.disabled = Math.max(...keys) + 12 > max
      const middle = short(
        'Reset pitch',
        (shift > 0 ? '+' : '') + shift + ' st',
        () => move(-shift),
        'flat'
      )
      function move(amount) {
        shift += amount
        draw()
      }
      return row('try-octave', down, middle, up)
    }

    function skipMissing() {
      for (const route of result.missing) route.to = null
      refresh()
    }

    function refresh(focus) {
      comparing = false
      skip.hidden = true
      result = null
      const scroll = focus ? details.scrollTop : 0
      const nodes = []
      try {
        result = fit.build(shift)
        const { patch: next, missing, skipped } = result
        const n = next.seq.events.length
        if (!s.kit) nodes.push(...U.phrase.layers(next))
        if (!n) {
          report('Assign a pad to hear this kit', true)
        } else if (missing.length) {
          skip.hidden = false
          const unit = missing.length === 1 ? ' row' : ' rows'
          report(
            (s.kit ? n + ' / ' + seq.events.length + ' hits · ' : '') +
              missing.length +
              unit +
              ' left',
            true
          )
        } else {
          const count = (n === seq.events.length ? '' : n + ' / ') + seq.events.length
          const unit = s.kit ? (n === 1 ? ' hit' : ' hits') : n === 1 ? ' note' : ' notes'
          report(count + unit + (skipped ? ' · ' + skipped + ' holds skipped' : ''))
        }
      } catch (error) {
        report(error.message + ' · hearing original', true)
      }
      for (const route of fit.rows) {
        nodes.push(assignment(seq, route, refresh))
      }
      details.replaceChildren(...nodes)
      details.scrollTop = scroll
      if (focus)
        details.querySelector('[data-assign="' + focus + '"]')?.focus({ preventScroll: true })
      hear()
    }

    function draw() {
      const controls = [span('borrow-title', patch.name), K.gap()]
      if (!s.kit) controls.push(octave())
      if (file.other) controls.push(U.sounds.side(file, patch, choose))
      bar.replaceChildren(...controls)
      refresh()
    }

    function choose(candidate) {
      patch = candidate
      const key = entry.key + ':' + (patch === file.patch ? 'A' : 'B')
      fit = assignments.get(key)
      if (!fit) {
        fit = M.patternFit(source, patch)
        assignments.set(key, fit)
      }
      draw()
    }

    function select(item) {
      entry = item
      if (!item) {
        patch = result = null
        skip.hidden = true
        bar.replaceChildren()
        details.replaceChildren()
        report('')
        hear()
        return
      }
      file = item.open()
      choose(file.second ? file.other : file.patch)
    }

    dialog.addEventListener('close', cancelPreview, { once: true })
    dialog.onkeydown = (e) => {
      if (e.isComposing || e.defaultPrevented) return
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) accept()
      else if (e.key === ' ' && e.target.tagName !== 'INPUT') toggle()
      else return
      e.preventDefault()
    }
    playback()
    browser.start(true)
  }

  U.trySound = trySound
})(KNF, KNF.Instruments, KNF.Instruments.UI)
