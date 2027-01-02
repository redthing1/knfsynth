import { pressed, button, short, cmd } from '../fabric/elements.js'
import { isOscillator, effectTaps, menuTaps } from '../../knf/patch/catalog.js'
import { auditionKey } from './audition.js'
import { followPath } from './listen_path.js'
import { onHold, pressLatch } from '../fabric/input.js'
import {
  get,
  part,
  editor,
  modeSelection,
  stackSelection,
  partSelection,
  hasBand,
  cycleSelection,
  betweenFrames,
  harmonicSelection,
  outputName,
  contactOwner,
  contactSelection,
  partialSelection,
  val,
  sendName
} from './context.js'
import { blend, frameAt } from '../model/wavetable.js'
import { gridOf } from '../../knf/patch/cycles.js'
import { harmonicRange, isolate } from '../model/harmonics.js'
import { inStack } from '../model/stack.js'
import { contact } from '../model/contact.js'
import { refresh, live } from './live.js'

function setSolo(id) {
  const s = editor.session
  if (s.soloParts && id === s.soloParts) s.soloParts = null
  else s.solo = s.solo === id ? '' : id
  editor.audio.solo(s.solo)
  listen('')
}

function groupParts() {
  const { session: s, view } = editor
  const group = view.together
  if (!group || group.receiver || group.response) return []
  const parts = new Set()
  for (const id of group.ids) {
    const owner = part(id)
    if (owner) parts.add(owner.id)
    else if (get(id)?.kind === 'pad') {
      for (const b of s.p.parts) if (b.pad === id) parts.add(b.id)
    }
  }
  return parts.size > 1 && parts.size < s.p.parts.length ? [...parts] : []
}

export function syncGroupSolo() {
  const s = editor.session
  if (!s.soloParts) return
  const ids = groupParts()
  if (ids.length === s.soloParts.length && ids.every((id) => s.soloParts.includes(id))) return
  s.soloParts = null
  editor.audio.solo(s.solo)
  editor.redraw.monitor()
}

export function groupSolo() {
  const s = editor.session
  const ids = groupParts()
  if (!ids.length) return null
  const toggle = () => {
    s.soloParts = s.soloParts ? null : ids
    editor.audio.solo(s.solo)
    listen('')
  }
  const names = ids.map((id) => get(id).name).join(', ')
  const key = short('Solo ' + names, 'Solo ' + ids.length, toggle, 'key group-solo')
  key.title += ' · Hold to compare'
  onHold(key, () => {
    const group = editor.view.together
    toggle()
    const during = s.soloParts
    const owner = ids.includes(editor.view.part) ? editor.view.part : ids[0]
    const note = idle() ? auditionKey(get(owner)) : null
    return () => {
      note?.release(true)
      if (editor.session !== s || editor.view.together !== group || s.soloParts !== during) return
      toggle()
    }
  })
  return live(key, (n) => pressed(n, !!s.soloParts))
}

// The headphones override the monitor, never the solo underneath it.
let endTap

const cursors = ['peak', 'frequency', 'frequencyIn', 'harmonic']
const ringBands = ['mode', 'modeB']

function available(m, band) {
  if (!m) return false
  if (band === 'stack') {
    if (m.kind !== 'part') return false
    const count = val(m, 'stack')
    return count > 1 && partSelection(m).i < count
  }
  if (band === 'divided' || band === 'pulse') return m.kind === 'osc'
  if (band === 'member') return isOscillator(m) && inStack(val(m, 'unison'), stackSelection(m)?.i)
  if (band === 'frame' || band === 'harmonics') return m.kind === 'table'
  if (ringBands.includes(band) || band === 'bodyA' || band === 'bodyB') return m.kind === 'body'
  if (band === 'contact') return !!contactOwner(m)
  if (band === 'partial') return m.kind === 'bank'
  if (band === 'harmonic') return m.kind === 'wave'
  if (band === 'peak') return 'peakWidth' in m
  if (band === 'band' || band === 'rest') return hasBand(m)
  if (effectTaps.parallel.includes(band)) return !!editor.session.branchInputs(m).length
  if (Object.values(effectTaps).some((taps) => taps.includes(band)))
    return effectTaps[m.kind]?.includes(band)
  return true
}

export function validateMonitor() {
  const s = editor.session
  if (s.monitor && !available(get(s.monitor), s.band)) listen('')
}

// Rebind an isolated selection only when its subject or program changes.
export function updateDrawingListen(changed) {
  const { session: s, view } = editor
  if (changed && (s.monitor !== changed.id || s.band !== 'frame' || s.monitorIndex !== null)) return
  if (!['frame', 'contact', 'partial', 'harmonics'].includes(s.band)) return
  const source = get(s.monitor)
  const owner = s.band === 'contact' ? contactOwner(source) : source
  const wave =
    s.band === 'harmonics' &&
    source &&
    ['Wave', 'Between'].includes(harmonicSelection(source).v.mode)
  if (!owner || owner.id !== view.drawingId || wave) listen('')
  else followSelection(source, s.band)
}

function monitor(id, band = '', index, strike) {
  const s = editor.session
  const m = get(id)
  let cycle
  if (!available(m, band)) s.setMonitor()
  else {
    if (band === 'frame' && index == null) {
      const pair = betweenFrames(m)
      // An interpolated cycle has no frame index, even at an endpoint.
      index = pair ? null : cycleSelection(m).index
      if (pair) {
        const mode = val(m, 'cycles').blend
        const samples = blend([pair.from, pair.to], pair.at, mode)
        cycle = gridOf([{ at: 0, samples }])
        if (mode === 'aligned') cycle.blend = mode
      }
    }
    if (band === 'member') index = stackSelection(m).i
    if (band === 'stack') index = partSelection(m).i
    if (ringBands.includes(band)) index = modeSelection(m).i
    if (band === 'contact') index = contactSelection(contactOwner(m)).indices
    if (band === 'partial') index = partialSelection(m).i
    if (band === 'harmonics') {
      const { v, samples, aligned } = harmonicSelection(m)
      cycle = isolate(samples, v.i, v.last, aligned)
    }
    s.setMonitor(id, band, index, strike)
  }
  editor.audio.listen(s.monitor, s.band, s.monitorIndex, cycle, s.monitorStrike)
  editor.redraw.monitor()
  refresh()
}

export function followSelection(m, band, index) {
  const s = editor.session
  if (!s.monitor || s.band !== band) return
  const through = band === 'contact' && contactOwner(get(s.monitor)) === m
  if (s.monitor === m.id || through) monitor(s.monitor, band, index, s.monitorStrike)
}

function listen(id, band = '') {
  endTap?.()
  monitor(id === editor.session.monitor && band === editor.session.band ? '' : id, band)
}

// switching scan ranges should follow a latched listen, but leave a
// momentary comparison, whole source or unrelated solo alone.
export function followBand(m, group) {
  followMonitor(m, ['band', 'rest'], group ? 'band' : 'rest')
}

export function followRing(m, partner) {
  followMonitor(m, ringBands, partner ? 'modeB' : 'mode')
}

export function followMonitor(m, choices, next) {
  const { monitor, band } = editor.session
  if (endTap || monitor !== m.id || !choices.includes(band)) return
  if (band !== next) listen(m.id, next)
}

function compare({ press, cancel, shift, strike = false }) {
  endTap?.()
  const s = editor.session
  const { monitor: old, band: oldBand } = s
  let restore, thumbnail
  const hear = (id, band, detail, input) => {
    if (editor.session !== s) return
    // A thumbnail is a temporary reference. Keep the pencil and the
    // transition where they are even when a frame listen is latched.
    const returning = thumbnail
    thumbnail = band === 'frame' && !!detail?.frame
    if (thumbnail) return monitor(id, band, detail.frame(detail.value), input)
    // a moving cursor has no patch selection to restore.
    if (detail && cursors.includes(band)) {
      detail.select(detail.value)
      if (s.monitor === id && s.band === band && input === s.monitorStrike)
        return editor.audio.listen(id, band, detail.value, undefined, input)
      return monitor(id, band, detail.value, input)
    }
    if (band === 'step' && detail) {
      detail.select()
      return monitor(id, band, detail.value)
    }
    if (detail?.select) {
      // keep an existing multi-selection together and return a pinned
      // listen to the exact voice it had before the gesture.
      restore ??= detail.keepGroup?.()
      if (!restore && id === old && (band === oldBand || detail.outlets?.includes(oldBand))) {
        const original = detail.current()
        restore = () => detail.select(original)
      }
      detail.select(detail.value)
    }
    if (returning || s.monitor !== id || s.band !== band || s.monitorStrike !== input)
      monitor(id, band, undefined, input)
  }
  endTap = cancel ?? (() => finish(false))

  // strike again at the next stage or picked drum component. a continuous
  // sweep through a spectrum keeps the same key under the cursor.
  let key
  function visit({ id, band, detail, strike: input, path, audition }) {
    if (editor.session !== s) return
    const picked =
      input !== s.monitorStrike || detail?.hand || (key?.pad && detail && !cursors.includes(band))
    const attack = strike && (!key || id !== s.monitor || band !== s.band || detail?.play || picked)
    hear(id, band, detail, input)
    if (attack) {
      key?.release(true)
      key = detail?.play ? detail.play() : auditionKey(audition || get(id) || s.p.main, { path })
    }
  }
  const stop = followPath(press, visit, endTap, shift)

  function finish(latched) {
    endTap = null
    key?.release(true)
    const moved = stop()
    if (editor.session !== s) return
    restore?.()
    if (!latched || moved) hear(old, oldBand)
    else if (s.monitor === old && s.band === oldBand) hear('', '')
  }
  return finish
}

function idle() {
  const { info } = editor.audio
  const held = info?.key != null && info.gate == null
  return !editor.playing && !info?.playing && !held
}

export function listenAlong(shift) {
  if (!endTap) compare({ shift, strike: idle() })
}

export function cancelListen() {
  if (!endTap) return false
  endTap()
  return true
}

export function listenOnHold(button) {
  onHold(button, (currentTarget, { pointerId, shiftKey }, cancel) => {
    const press = { currentTarget, pointerId, shiftKey }
    return compare({ press, cancel, strike: idle() })
  })
}

function pressTap(e) {
  if (e.isPrimary) pressLatch(e, (cancel) => compare({ press: e, cancel }))
}

function tapName(m, band) {
  if (m.kind === 'parallel' && effectTaps.parallel.includes(band)) {
    const side = 1 + effectTaps.parallel.indexOf(band)
    return m.name + ' · ' + editor.session.branchInputs(m)[side]
  }
  if (effectTaps[m.kind]?.includes(band)) return m.name + ' · ' + band
  if (band === 'input') return m.name + ' input'
  if (band === 'band' || band === 'rest') return outputName(m, band)
  if (band === 'frame') return 'Selected frame'
  if (band === 'harmonics') return 'Selected harmonics'
  if (band === 'divided') return 'Divided wave · Before level'
  if (band === 'pulse') return 'Added pulse · Before level'
  if (band === 'member') return 'Selected voice'
  if (band === 'stack') return 'Selected voice of ' + m.name
  if (band === 'mode') return 'Selected resonance'
  if (band === 'modeB') return 'Selected resonance · B'
  if (band === 'bodyA' || band === 'bodyB') return m.name + ' · Body ' + band.at(-1)
  if (band === 'contact')
    return m.kind === 'take' ? 'Selected grains · ' + m.name : 'Selected contacts'
  if (band === 'partial') return 'Selected partial'
  if (band === 'harmonic') return m.name + ' · Harmonic'
  if (band === 'peak') return m.name + ' · Spectrum'
  if (band === 'frequencyIn') return m.name + ' · In'
  if (band === 'frequency') return m.name + ' · Out'
  if (m.kind === 'feed') return 'Send → ' + get(m.to).name
  if (m.kind === 'part') return m.name + ' · Part out'
  if (m.kind === 'pad') return m.name + ' · Pad out'
  if (m.kind === 'main') return editor.session.kit ? 'All pads' : 'All parts'
  if (m.kind === 'amp') return m.name + ' output'
  return m.name
}

function tap(m, band = menuTaps[m.kind]?.[0] ?? '', text) {
  const name = m.kind === 'feed' ? soloName(m) : tapName(m, band)
  const el = button('Listen to ' + name + ' alone', {
    icon: text ? undefined : 'headphones',
    text,
    style: 'icon monitor',
    action(e) {
      if (e.detail === 0) listen(m.id, band) // keyboard and assistive activation
    }
  })
  el.title = name + (m.kind === 'lane' ? ' · Pre-fader' : '') + ' · Hold or drag across names'
  el.addEventListener('pointerdown', pressTap)
  el.dataset.tap = m.id
  el.dataset.band = band
  return live(el, (n) =>
    pressed(n, editor.session.monitor === m.id && editor.session.band === band)
  )
}

export function monitorName() {
  const { session: s } = editor
  const m = get(s.monitor)
  if (!m) return soloLabel()
  const labelFor = (m) => {
    if (s.band === 'step') return m.name + ' · Step ' + (s.monitorIndex + 1)
    if (s.band === 'frame') {
      const pair = betweenFrames(m)
      if (pair && s.monitorIndex === null) return m.name + ' · ' + +(pair.at * 100).toFixed(2) + '%'
      const { row, i } = frameAt(val(m, 'cycles'), s.monitorIndex ?? cycleSelection(m).index)
      return (
        (val(m, 'cycles').rows.length > 1 ? 'Row ' + (row + 1) + ' · ' : '') + 'Frame ' + (i + 1)
      )
    }
    if (s.band === 'harmonics') {
      const { v } = harmonicSelection(m)
      return (v.i === v.last ? 'Harmonic ' : 'Harmonics ') + harmonicRange(v.i, v.last)
    }
    if (s.band === 'stack') return m.name + ' · Voice ' + (partSelection(m).i + 1)
    if (s.band === 'member') {
      const { i } = stackSelection(m)
      return m.name + ' · ' + (i ? 'Voice ' + i : 'Root')
    }
    if (ringBands.includes(s.band)) {
      const side = s.band === 'modeB' ? 'B · ' : ''
      return m.name + ' · ' + side + (modeSelection(m).i + 1)
    }
    if (s.band === 'partial') return 'Partial ' + (partialSelection(m).i + 1)
    if (s.band === 'contact') {
      const source = contactOwner(m)
      if (!source) return m.name
      const { i, indices } = contactSelection(source)
      const name =
        indices.length > 1
          ? indices.length + ' contacts'
          : contact.name(val(source, 'contacts')[i], i)
      return m === source ? name : name + ' → ' + m.name
    }
    return tapName(m, s.band)
  }
  if (s.monitorStrike) {
    const { id, index } = s.monitorStrike
    const hand = get(id)
    if (hand) {
      const hit = contact.name(val(hand, 'contacts')[index], index)
      return hit + ' → ' + (m.kind === 'part' ? m.name : labelFor(m))
    }
  }
  const owner = m.kind !== 'part' && m.id !== editor.view.drawingId && part(m.id)
  return [owner?.name, labelFor(m)].filter(Boolean).join(' · ')
}

export function soloLabel() {
  const s = editor.session
  return s.soloParts ? s.soloParts.length + ' parts' : soloName(get(s.solo))
}

export function soloName(m) {
  return m?.kind === 'feed' ? sendName(m) + ' → ' + get(m.to).name : m?.name
}

function soloAction(m) {
  const active = editor.session.solo === m.id
  return cmd(active ? 'Clear solo' : 'Solo ' + soloName(m), () => setSolo(m.id))
}

function solo(m) {
  const key = short('Solo ' + soloName(m), 'S', () => setSolo(m.id), 'solo')
  key.dataset.solo = m.id
  return live(key, (n) => pressed(n, editor.session.solo === m.id))
}

export { setSolo, listen, tap, tapName, solo, soloAction }
