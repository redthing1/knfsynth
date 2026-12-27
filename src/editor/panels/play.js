;(function (K, M, U) {
  'use strict'
  const {
    div,
    row,
    span,
    cls,
    short,
    pressed,
    icon,
    head,
    panel,
    number,
    knob,
    fader,
    menu,
    cmd,
    id,
    live,
    motion,
    $,
    $$,
    midi,
    say
  } = U
  const keys = 'awsedftgyhujkolp;'
  const pads = 'asdfghjk'
  const pressedKeys = new Map(),
    timers = new Map()
  let serial = 0
  function firing(e) {
    const key = e.pad ? e.pad + (e.alt ? 'B' : 'A') : e.key
    const token = String(key)
    if (pressedKeys.has(e.id)) pressedKeys.set(e.id, token)
    for (const n of $$('[data-trigger="' + token + '"]')) n.classList.add('lit')
    const slot = e.pad ? $('.pad[data-pad="' + e.pad + '"]') : null
    slot?.classList.add('lit')
    clearTimeout(timers.get(token))
    timers.set(
      token,
      setTimeout(() => {
        timers.delete(token)
        slot?.classList.remove('lit')
        if (![...pressedKeys.values()].includes(token))
          for (const n of $$('[data-trigger="' + token + '"]')) n.classList.remove('lit')
      }, 116)
    )
  }
  let followNote
  function followPitch(key) {
    U.v.note = M.clamp(key, 12, 108)
    if (followNote || U.v.aux !== 'Pattern' || U.v.fold || U.s.pending) return
    // a chord needs a single change of pitch rows. send all the notes first.
    followNote = requestAnimationFrame(() => {
      followNote = 0
      if (!U.s.pending && !U.v.fold) U.showPattern()
    })
  }

  function down(id, key, v, { pad, alt = false, preview = '', channel = 0 } = {}) {
    if (!U.s.kit && key !== U.v.note) followPitch(key)
    // a raw MIDI key can be outside the kit. let the player resolve the pad,
    // velocity split and sounding pitch, then light the articulation it played.
    pressedKeys.set(id, '')
    U.audio.hit({ key, v, id, pad: pad?.id || '', alt, preview, channel })
    if (!U.s.kit) firing({ id, key })
  }
  function up(id, cut) {
    const token = pressedKeys.get(id)
    pressedKeys.delete(id)
    if (token == null) return
    if (token && ![...pressedKeys.values()].includes(token))
      for (const c of $$('[data-trigger="' + token + '"]')) c.classList.remove('lit')
    U.audio.off(id, cut)
  }
  function poke(key, e = {}) {
    const name = 'aud' + ++serial
    const pad = U.s.p.pads.find((d) => d.id === e.pad)
    down(name, key, e.v || 100, { pad, alt: !!e.alt, preview: e.id })
    setTimeout(() => up(name), pad ? 172 : 420)
  }
  function strike(pad, alt) {
    if (pad) poke(pad.key, { alt, pad: pad.id, v: alt ? 63 : 112 })
  }
  function keyboardHit(k, on, soft = false) {
    if (!on) {
      up('kbd' + k)
      return
    }
    if (U.s.kit) {
      const d = U.s.p.pads[pads.indexOf(k)]
      if (d) down('kbd' + k, d.key, soft ? 58 : 110, { pad: d, alt: soft })
    } else if (keys.includes(k)) down('kbd' + k, U.v.first + keys.indexOf(k), soft ? 48 : 106)
  }
  function piano() {
    const { v } = U
    const kb = div('keyboard')
    let white = 0
    const nodes = []
    for (let i = 0; i <= Math.min(72, 108 - v.first); i++) {
      const key = v.first + i
      const black = [1, 3, 6, 8, 10].includes(key % 12)
      const n = short(
        midi(key) + (keys[i] ? ' · ' + keys[i].toUpperCase() : ''),
        !black && keys[i] ? keys[i].toUpperCase() : key % 12 === 0 ? midi(key) : '',
        () => {},
        'note ' + (black ? 'black' : 'white')
      )
      n.dataset.trigger = key
      n.tabIndex = -1
      n.style.setProperty('--index', white)
      nodes.push(n)
      if (!black) white++
    }
    kb.style.setProperty('--available', white)
    kb.append(...nodes)
    let active = new Map()
    function keydown(e) {
      const target = document.elementFromPoint(e.clientX, e.clientY)?.closest('.note')
      const k = target?.dataset.trigger
      if (!k || active.get(e.pointerId) === k) return
      const n = 'finger' + e.pointerId
      if (active.has(e.pointerId)) up(n)
      active.set(e.pointerId, k)
      const rect = target.getBoundingClientRect()
      const vel = e.shiftKey
        ? 49
        : Math.round(50 + 76 * M.clamp((e.clientY - rect.y) / rect.height))
      down(n, +k, vel)
    }
    kb.onpointerdown = (e) => {
      if (e.button === 0) {
        e.preventDefault()
        kb.setPointerCapture(e.pointerId)
        keydown(e)
      }
    }
    kb.onpointermove = (e) => {
      if (kb.hasPointerCapture(e.pointerId)) keydown(e)
    }
    kb.onlostpointercapture = (e) => {
      up('finger' + e.pointerId)
      active.delete(e.pointerId)
    }
    return kb
  }
  function triggerStrip() {
    const s = U.s
    return row(
      'trigger-bank',
      s.p.pads.map((d, i) => {
        const pair = [d.main, d.alt].map((name, a) => {
          const key = short(d.name + ' · ' + name, name, (e) => strike(d, !!a), 'key pad-key')
          key.dataset.trigger = d.id + (a ? 'B' : 'A')
          return key
        })
        return div(
          'hit-pair',
          row('pad-title', span('', pads[i]?.toUpperCase() || ''), span('', d.name)),
          ...pair
        )
      })
    )
  }
  function shiftOct(delta) {
    const v = U.v
    v.first = M.clamp(v.first + delta * 12, 12, 72)
    U.renderPlay()
  }
  function setLoop(want) {
    U.playing = want
    U.audio.loop(want)
    refreshLoop()
  }
  function refreshLoop() {
    const b = $('#toggle')
    if (!b) return
    b.replaceChildren(K.icon(U.playing ? U.glyph('stop') : 'right'), U.playing ? 'Stop' : 'Play')
    pressed(b, U.playing)
    b.setAttribute('aria-label', U.playing ? 'Stop loop' : 'Play loop')
    if (!U.playing) for (const n of $$('.playing')) n.classList.remove('playing')
  }
  function clearKeys() {
    pressedKeys.clear()
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
    for (const c of $$('.lit')) c.classList.remove('lit')
  }
  function stop() {
    U.playing = false
    U.audio.stop()
    clearKeys()
    refreshLoop()
  }
  U.input = {
    press: (id, key, v, channel) => down(id, key, v, { channel }),
    release: up,
    pressure(value) {
      U.pressure.value = value
    },
    bend(value) {
      U.audio.bend(value)
    }
  }

  async function midiConnect() {
    try {
      const count = await U.midiInput.toggle()
      say(U.midiInput.enabled ? 'MIDI · ' + count + ' inputs' : 'MIDI off')
      U.renderPlay()
    } catch {
      say('MIDI unavailable · use the keys below')
    }
  }
  function renderPlay() {
    const s = U.s,
      v = U.v
    const toggle = id(
      short('Play loop · Space', 'Play', () => setLoop(!U.playing), 'key play-loop'),
      'toggle'
    )
    const extra = row(
      'transport-small',
      short('Open the editable test pattern', 'Pattern', () => U.setDock('Pattern'), 'flat'),
      number(s.p.seq, 'bpm')
    )
    const transport = panel('transport', toggle, extra)
    const oct = s.kit
      ? null
      : div(
          'octave',
          row(
            'oct-buttons',
            icon('Octave down · Z', 'minus', () => shiftOct(-1)),
            span('', midi(v.first)),
            icon('Octave up · X', 'plus', () => shiftOct(1))
          ),
          K.fader(U.pressure, { horizontal: true, length: 58, caption: '' }),
          span('pr-label', 'Pressure')
        )
    const pianoPanel = panel('play-input', oct, s.kit ? triggerStrip() : piano())
    const meter = U.mark(
      div('out-meter', id(span('meter-in'), 'meter')),
      'Amber when output protection is working'
    )
    const output = panel(
      'out-strip',
      div(
        'master-info',
        U.host.devices?.output() ?? span('main-title', 'Output'),
        meter,
        row(
          'out-controls',
          U.host.devices?.input() ??
            (U.midiInput &&
              pressed(
                short('Enable MIDI input', 'MIDI', midiConnect, 'flat midi'),
                U.midiInput.enabled
              )),
          short('All notes off · Esc', 'Panic', stop, 'flat')
        )
      ),
      knob(s.p.main, 'level', 'Volume')
    )
    $('#play').replaceChildren(transport, pianoPanel, output)
    for (const token of pressedKeys.values())
      for (const key of $$('[data-trigger="' + token + '"]')) key.classList.add('lit')
    refreshLoop()
  }
  Object.assign(U, {
    renderPlay,
    keyboardHit,
    clearKeys,
    raiseFinger: (id) => up('finger' + id),
    shiftOct,
    firing,
    stop,
    setLoop,
    keys,
    pads,
    poke,
    strike,
    pressure: new K.Parameter({ name: 'Pressure', min: 0, max: 127, initial: 0, step: 1 })
  })
})(KNF, KNF.Instruments, KNF.Instruments.UI)
