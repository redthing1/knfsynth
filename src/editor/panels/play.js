import { keyMotion } from '../fabric/adjustment.js'
import { fader as controlFader } from '../fabric/controls.js'
import {
  div,
  row,
  span,
  panel,
  pressed,
  id,
  $,
  $$,
  mark,
  gap,
  short,
  icon
} from '../fabric/elements.js'
import { fmt, midi } from '../fabric/parameter.js'
import { keyboard } from '../fabric/keyboard.js'
import { symbol } from '../fabric/symbols.js'
import { keyVelocity, padVelocity } from '../model/velocity.js'
import { ranges } from '../model/ranges.js'
import { choke } from '../model/choke.js'
import { clamp } from '../model/patch.js'
import { editor, get, pressure, wheel } from '../workspace/context.js'
import { endTappedAudition } from '../workspace/audition.js'
import { number, knob, segments } from '../workspace/controls.js'
import { motion } from '../workspace/live.js'
import { say } from '../workspace/messages.js'
import { read } from '../workspace/readout.js'
import { selectPad, setDock } from '../workspace/navigation.js'
import { into, rememberScroll } from '../workspace/scroll.js'

const keys = 'awsedftgyhujkolp;'
const pads = 'asdfghjkwertyuio'
const fingers = new Map()

// One audition key, independent of held keys and released by the step clock.
export function auditionStrike({ id: preview, key, v, pad, alt }) {
  const id = 'step-audition'
  editor.audio.off(id)
  editor.audio.hit({ id, preview, key, v, pad, alt })
}

const pressedKeys = new Map(),
  timers = new Map()
let serial = 0
function firing(e) {
  const key = e.pad ? e.pad + (e.alt ? 'B' : 'A') : e.key
  const token = String(key)
  if (pressedKeys.has(e.id)) pressedKeys.set(e.id, token)
  for (const n of $$('[data-trigger="' + token + '"]')) {
    n.style.setProperty('--velocity', e.v / 127)
    n.classList.add('lit')
  }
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
  const previous = editor.view.note
  editor.view.note = clamp(key, 12, 108)
  if (followNote || editor.view.aux !== 'Pattern' || editor.folded || editor.session.pending) return
  // a chord needs a single change of pitch rows. send all the notes first.
  followNote = requestAnimationFrame(() => {
    followNote = 0
    if (editor.session.pending || editor.folded) return
    if (editor.view.note !== previous) editor.redraw.pattern()
    if (editor.dockMode === 'single')
      $('#lower [data-pitch="' + editor.view.note + '"]')
        ?.closest('.beat-lane')
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  })
}

function down(id, key, v, { pad, alt = false, channel = 0 } = {}) {
  endTappedAudition()
  if (!editor.session.kit) followPitch(key)
  // a raw MIDI key can be outside the kit. let the player resolve the pad,
  // velocity split and sounding pitch, then light the articulation it played.
  pressedKeys.set(id, '')
  editor.audio.hit({ key, v, id, pad: pad?.id || '', alt, channel })
  if (!editor.session.kit) firing({ id, key, v })
  $('.range-view')?.strike({ key, velocity: v, pad: pad?.id, alt })
}

function up(id, cut) {
  const token = pressedKeys.get(id)
  pressedKeys.delete(id)
  if (token == null) return
  if (token && ![...pressedKeys.values()].includes(token))
    for (const c of $$('[data-trigger="' + token + '"]')) c.classList.remove('lit')
  editor.audio.off(id, cut)
}

function poke(key, e = {}) {
  const name = 'aud' + ++serial
  const pad = editor.session.p.pads.find((d) => d.id === e.pad)
  down(name, key, e.v || 100, { pad, alt: !!e.alt })
  setTimeout(() => up(name), editor.session.kit ? 172 : 420)
}

function strike(pad, alt) {
  if (pad) poke(pad.key, { alt, pad: pad.id, v: padVelocity(pad, alt) })
}

function keyboardHit(k, on, soft = false) {
  if (!on) {
    up('kbd' + k)
    return
  }
  if (editor.session.kit) {
    const key = pads.indexOf(k)
    if (key < 0) return
    const index = editor.view.padFirst + key
    const pad = editor.session.p.pads[index]
    if (!pad) return
    down('kbd' + k, pad.key, padVelocity(pad, soft), { pad, alt: soft })
    revealPad(index)
  } else if (keys.includes(k)) {
    down('kbd' + k, editor.view.first + keys.indexOf(k), keyVelocity(soft))
  }
}

function pressFinger(e, target, key, velocity, options) {
  const previous = fingers.get(e.pointerId)
  const id = 'finger' + ++serial
  const value = pressure.value / 127
  const move = keyMotion(e.clientX, e.clientY, value, e.altKey || !!options?.pad)
  const name = options?.pad ? target.textContent : midi(key)
  fingers.set(e.pointerId, { id, target, move, value, bend: 0, name })

  // overlap the two keys so the player can glide without a new attack.
  down(id, key, velocity, options)
  if (previous) up(previous.id)
}

function moveFinger(e, press) {
  const finger = fingers.get(e.pointerId)
  if (!finger || !e.currentTarget.hasPointerCapture(e.pointerId)) return
  const change = finger.move(e.clientX, e.clientY)
  if (!change) return
  if (change.glide) return press(e, finger.target)

  const { pressure: value, bend } = change
  const tuning = bend * 2
  const bent = bend !== finger.bend
  if (!bent && value === finger.value) return
  if (bent) editor.audio.keyTuning(finger.id, tuning)
  if (value !== finger.value) editor.audio.keyPressure(finger.id, value)
  finger.bend = bend
  finger.value = value

  if (!finger.mark) {
    finger.mark = span('key-touch')
    finger.target.append(finger.mark)
  }
  finger.mark.style.setProperty('--pressure', value)
  finger.mark.style.setProperty('--bend', bend)
  const amount = Math.round(value * 127)
  if (bend || bent) {
    const pitch = (tuning > 0 ? '+' : '') + fmt(tuning * 100) + ' ct'
    read(finger.name, pitch + (amount ? ' · Pressure ' + amount : ''))
  } else read(finger.name + ' · Pressure', amount)
}

function playable(node, pad, alt = false) {
  function contact(e, target, play) {
    if (!target) return
    const bounds = target.getBoundingClientRect()
    const velocity = pad
      ? padVelocity(pad, alt, (e.clientX - bounds.x) / bounds.width)
      : keyVelocity(e.shiftKey, (e.clientY - bounds.y) / bounds.height)
    const key = pad ? pad.key : +target.dataset.trigger
    const label = pad ? pad.name + ' · ' + target.textContent : midi(key)
    if (play) pressFinger(e, target, key, velocity, pad && { pad, alt })
    const part = !pad && get(editor.view.part)
    const miss = part && ranges.missed(part, key, velocity)
    read(label + ' · Velocity', velocity, miss && part.name + ' · ' + miss)
  }

  function press(e, previous) {
    const target = pad ? node : document.elementFromPoint(e.clientX, e.clientY)?.closest('.note')
    if (target !== previous) contact(e, target, true)
  }

  node.onpointerdown = (e) => {
    if (e.button !== 0 || e.ctrlKey) return
    e.preventDefault()
    node.setPointerCapture(e.pointerId)
    press(e)
  }
  node.onpointermove = (e) => {
    if (fingers.has(e.pointerId)) moveFinger(e, press)
    else if (!e.buttons && !editor.session.pending)
      contact(e, pad ? node : e.target.closest('.note'), false)
  }
  node.onlostpointercapture = (e) => raiseFinger(e.pointerId)
  // Notes play on contact. A synthetic click after rotation or folding
  // the keyboard can land on the transport under a released finger.
  node.ontouchend = (e) => {
    if (e.cancelable) e.preventDefault()
  }
  return node
}

function piano() {
  const { view: v } = editor
  const kb = keyboard(v.first, Math.min(73, 109 - v.first), (key, name, black, i) => {
    const n = short(
      name + (keys[i] ? ' · ' + keys[i].toUpperCase() : ''),
      !black && keys[i] ? keys[i].toUpperCase() : key % 12 === 0 ? name : '',
      () => {},
      'note'
    )
    n.title += ' · Velocity ↓ · Pressure ↑ · Alt ↔ Bend'
    n.dataset.trigger = key
    if (!black) n.dataset.note = key % 12 === 0 ? name : name[0]
    n.tabIndex = -1
    return n
  })
  return playable(kb)
}

export function padTarget(node, pad, stroke) {
  node.dataset.pad = pad.id
  if (stroke) node.dataset.stroke = stroke
  return node
}

export function strokeTabs(pad, selected, choose, shared = false) {
  const options = shared ? ['', 'A', 'B'] : ['A', 'B']
  const labels = { '': 'Shared', A: pad.main, B: pad.alt }
  const tabs = segments(
    shared ? 'Edit stroke' : 'Stroke',
    options.map((key) => ({ name: labels[key], text: span('stroke-name', labels[key]) })),
    labels[selected],
    (_, i) => {
      // Changing either the edit scope or the hit rebuilds its tabs.
      const focused = tabs.contains(document.activeElement)
      choose(options[i])
      if (focused && !tabs.isConnected) {
        const area = shared ? '#context .scopes' : '.note-edit'
        $(area + ' [role="radio"][aria-checked="true"]')?.focus({ preventScroll: true })
      }
    }
  )
  options.forEach((key, i) => {
    const button = tabs.children[i]
    if (key) padTarget(button, pad, key)
    if (shared) button.title = key ? 'Edit ' + labels[key] + ' only' : 'Edit both strokes'
  })
  return tabs
}

function revealPad(index) {
  const strip = $('#play .trigger-bank')
  if (strip) into(strip.children[index], strip)
}

function triggerStrip() {
  const s = editor.session
  return row(
    'trigger-bank',
    s.p.pads.map((d, i) => {
      const pair = [d.main, d.alt].map((name, a) => {
        const alt = !!a
        const key = short(
          d.name + ' · ' + name,
          name,
          (e) => {
            if (!e.detail) strike(d, alt)
          },
          'key pad-key'
        )
        padTarget(key, d, alt ? 'B' : 'A')
        key.title += choke.suffix(d) + ' · Velocity → · Pressure ↑ · Bend ↔'
        key.dataset.trigger = d.id + key.dataset.stroke
        return playable(key, d, alt)
      })
      const title = short(
        'Edit ' + d.name + ' pad',
        [span('', pads[i - editor.view.padFirst]?.toUpperCase() || ''), span('', d.name)],
        () => selectPad(d.id),
        'pad-title'
      )
      return div('hit-pair', padTarget(pressed(title, s.pad === d.id), d), ...pair)
    })
  )
}

function shiftKeys(delta) {
  const { view: v, session: s } = editor
  if (s.kit) {
    const first = v.padFirst + delta * pads.length
    if (first < 0 || first >= s.p.pads.length) return
    v.padFirst = first
    renderPlay()
    const bank = $('#play .trigger-bank')
    bank.children[first].scrollIntoView({ block: 'nearest', inline: 'start' })
  } else {
    v.first = clamp(v.first + delta * 12, 12, 72)
    renderPlay()
  }
}

function keyRange() {
  const { view: v, session: s } = editor
  const size = s.p.pads.length
  if (s.kit && size <= pads.length) return
  const previous = icon(s.kit ? 'Previous pads · Z' : 'Octave down · Z', 'minus', () =>
    shiftKeys(-1)
  )
  const next = icon(s.kit ? 'Next pads · X' : 'Octave up · X', 'plus', () => shiftKeys(1))
  const end = Math.min(size, v.padFirst + pads.length)
  const name = s.kit ? v.padFirst + 1 + '–' + end : midi(v.first)
  previous.disabled = s.kit ? v.padFirst === 0 : v.first <= 12
  next.disabled = s.kit ? end === size : v.first >= 72
  return row('oct-buttons', previous, span('', name), next)
}

function setLoop(want) {
  if (want) endTappedAudition()
  editor.playing = want
  editor.audio.loop(want)
  refreshLoop()
}

function refreshLoop() {
  const b = $('#toggle')
  if (!b) return
  b.replaceChildren(symbol(editor.playing ? 'stop' : 'right'), editor.playing ? 'Stop' : 'Play')
  pressed(b, editor.playing)
  b.setAttribute('aria-label', editor.playing ? 'Stop loop' : 'Play loop')
  if (!editor.playing) for (const n of $$('.playing')) n.classList.remove('playing')
}

function clearKeys() {
  for (const finger of fingers.values()) finger.mark?.remove()
  fingers.clear()
  pressedKeys.clear()
  for (const timer of timers.values()) clearTimeout(timer)
  timers.clear()
  for (const c of $$('.lit')) c.classList.remove('lit')
}

function stop() {
  editor.playing = false
  editor.audio.stop()
  clearKeys()
  refreshLoop()
}

export const input = {
  get idle() {
    return !this.held && !editor.playing && !editor.audio.info?.playing
  },
  get held() {
    return pressedKeys.size > 0
  },
  press: (id, key, v, channel) => down(id, key, v, { channel }),
  release: up,
  keyPressure: (id, value) => editor.audio.keyPressure(id, value),
  keySustain: (id) => editor.audio.keySustain(id),
  wheel(value) {
    wheel.value = value
  },
  pressure(value) {
    pressure.value = value
  },
  bend(value) {
    editor.audio.bend(value)
  }
}

async function midiConnect() {
  try {
    const count = await editor.midiInput.toggle()
    say(editor.midiInput.enabled ? 'MIDI · ' + count + ' inputs' : 'MIDI off')
    renderPlay()
  } catch {
    say('MIDI unavailable · use the keys below')
  }
}

function controlStrip(param) {
  return row(
    'expression',
    span('pr-label', param.name),
    controlFader(param, { horizontal: true, length: 58 })
  )
}

export function tempoControl(labeled = false) {
  const field = number(editor.session.p.seq, 'bpm')
  const local = field.firstChild
  const host = mark(span('host-tempo'), 'Project tempo')
  const label = span('pair-name', 'Tempo')
  let previous
  function update(info) {
    const bpm = info?.hostBpm || 0
    if (bpm === previous) return
    if (!!bpm !== !!previous) {
      field.replaceChildren(bpm ? host : local)
      label.textContent = bpm ? 'Host' : 'Tempo'
    }
    if (bpm) host.textContent = fmt(bpm) + ' bpm'
    previous = bpm
  }
  update(editor.audio?.info)
  motion(field, update)
  return labeled ? row('pair', label, gap(), field) : field
}

function renderPlay() {
  const s = editor.session,
    v = editor.view
  const toggle = id(
    short('Play loop · Space', 'Play', () => setLoop(!editor.playing), 'key play-loop'),
    'toggle'
  )
  const extra = row(
    'transport-small',
    short('Open the editable test pattern', 'Pattern', () => setDock('Pattern'), 'flat'),
    tempoControl()
  )
  const transport = panel('transport', toggle, extra)
  const selected = s.kit && $('#play .pad-title[aria-pressed=true]')?.dataset.pad
  const reveal = s.kit && (selected !== s.pad || v.padFirst >= s.p.pads.length)
  const index = reveal ? s.p.pads.findIndex((pad) => pad.id === s.pad) : -1
  if (index >= 0) v.padFirst = index - (index % pads.length)
  const oct = div('octave', keyRange(), controlStrip(wheel), controlStrip(pressure))
  const pianoPanel = id(panel('play-input', oct, s.kit ? triggerStrip() : piano()), 'play-input')
  const meter = mark(
    div('out-meter', id(span('meter-in'), 'meter')),
    'Amber when output protection is working'
  )
  const output = panel(
    'out-strip',
    div(
      'master-info',
      editor.host.devices?.output() ?? span('main-title', 'Output'),
      meter,
      row(
        'out-controls',
        editor.host.devices?.input() ??
          (editor.midiInput &&
            pressed(
              short('Enable MIDI input', 'MIDI', midiConnect, 'flat midi'),
              editor.midiInput.enabled
            )),
        short('All notes off · Esc', 'Panic', stop, 'flat')
      )
    ),
    knob(s.p.main, 'level', 'Volume')
  )
  $('#play').replaceChildren(transport, pianoPanel, output)
  if (s.kit) {
    rememberScroll($('.trigger-bank', pianoPanel), v.scroll, 'pads')
    if (index >= 0) revealPad(index)
  }
  for (const token of pressedKeys.values())
    for (const key of $$('[data-trigger="' + token + '"]')) key.classList.add('lit')
  refreshLoop()
}

export function raiseFinger(pointer) {
  const finger = fingers.get(pointer)
  if (!finger) return
  fingers.delete(pointer)
  finger.mark?.remove()
  up(finger.id)
}

export {
  renderPlay,
  keyboardHit,
  clearKeys,
  shiftKeys,
  firing,
  stop,
  setLoop,
  keys,
  pads,
  poke,
  strike
}
