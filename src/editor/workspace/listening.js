import { $, pressed, span, icon, short, cmd } from '../fabric/elements.js'
import { canDrive, effectTaps } from '../../knf/patch/catalog.js'
import { symbol } from '../fabric/symbols.js'
import { followPath } from './listen_path.js'
import { pressLatch } from '../fabric/input.js'
import {
  get,
  part,
  editor,
  modeSelection,
  stackSelection,
  hasBand,
  cycleSelection,
  harmonicSelection,
  outputName,
  contactOwner,
  contactSelection,
  partialSelection,
  val,
  sendName
} from './context.js'
import { harmonicRange, isolate } from '../model/harmonics.js'
import { inStack } from '../model/stack.js'
import { contact } from '../model/contact.js'
import { refresh, live } from './live.js'
import { open, openField, openPart, selectPad } from './navigation.js'

function setSolo(id) {
  const s = editor.session
  s.solo = s.solo === id ? '' : id
  editor.audio.solo(s.solo)
  listen('')
}
// The headphones override the monitor, never the solo underneath it.
let endTap

function available(m, band) {
  if (!m) return false
  if (band === 'member') return canDrive(m) && inStack(val(m, 'unison'), stackSelection(m)?.i)
  if (band === 'frame' || band === 'harmonics') return m.kind === 'table'
  if (['mode', 'bodyA', 'bodyB'].includes(band)) return m.kind === 'body'
  if (band === 'contact') return !!contactOwner(m)
  if (band === 'partial') return m.kind === 'bank'
  if (band === 'band' || band === 'rest') return hasBand(m)
  if (Object.values(effectTaps).some((taps) => taps.includes(band)))
    return effectTaps[m.kind]?.includes(band)
  return true
}

export function validateMonitor() {
  const s = editor.session
  if (s.monitor && !available(get(s.monitor), s.band)) listen('')
}

function monitor(id, band = '') {
  const s = editor.session
  s.monitor = id && available(get(id), band) ? id : ''
  s.band = s.monitor ? band : ''
  let index = 0
  if (s.band === 'frame') index = cycleSelection(get(id)).index
  if (s.band === 'member') index = stackSelection(get(id)).i
  if (s.band === 'mode') index = modeSelection(get(id)).i
  if (s.band === 'contact') index = contactSelection(contactOwner(get(id))).indices
  if (s.band === 'partial') index = partialSelection(get(id)).i
  let cycle
  if (s.band === 'harmonics') {
    const { v, samples, aligned } = harmonicSelection(get(id))
    cycle = isolate(samples, v.i, v.last, aligned)
  }
  editor.audio.listen(s.monitor, s.band, index, cycle)
  monitorLabel()
  refresh()
}

export function followSelection(m, band) {
  const s = editor.session
  if (!s.monitor || s.band !== band) return
  const through = band === 'contact' && contactOwner(get(s.monitor)) === m
  if (s.monitor === m.id || through) monitor(s.monitor, band)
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

export function followMonitor(m, choices, next) {
  const { monitor, band } = editor.session
  if (endTap || monitor !== m.id || !choices.includes(band)) return
  if (band !== next) listen(m.id, next)
}

function compare(press, cancel) {
  endTap?.()
  const s = editor.session
  const { monitor: old, band: oldBand } = s
  let restore
  const hear = (id, band, detail) => {
    if (editor.session !== s) return
    if (detail) {
      // keep an existing multi-selection together and return a pinned
      // listen to the exact voice it had before the gesture.
      restore ??= detail.keepGroup?.()
      if (!restore && id === old && band === oldBand) {
        const original = detail.current()
        restore = () => detail.select(original)
      }
      detail.select(detail.value)
    }
    if (s.monitor !== id || s.band !== band) monitor(id, band)
  }
  endTap = cancel ?? (() => finish(false))
  const stop = followPath(press, hear, endTap)

  function finish(latched) {
    endTap = null
    const moved = stop()
    if (editor.session !== s) return
    restore?.()
    if (!latched || moved) hear(old, oldBand)
    else if (s.monitor === old && s.band === oldBand) hear('', '')
  }
  return finish
}

export function listenAlong() {
  if (!endTap) compare()
}

export function cancelListen() {
  if (!endTap) return false
  endTap()
  return true
}

function pressTap(e) {
  if (e.isPrimary) pressLatch(e, (cancel) => compare(e, cancel))
}

function tapName(m, band) {
  if (effectTaps[m.kind]?.includes(band)) return m.name + ' · ' + band
  if (band === 'input') return m.name + ' input'
  if (band === 'band' || band === 'rest') return outputName(m, band)
  if (band === 'frame') return 'Selected frame'
  if (band === 'harmonics') return 'Selected harmonics'
  if (band === 'member') return 'Selected voice'
  if (band === 'mode') return 'Selected resonance'
  if (band === 'bodyA' || band === 'bodyB') return m.name + ' · Body ' + band.at(-1)
  if (band === 'contact')
    return m.kind === 'take' ? 'Selected grains · ' + m.name : 'Selected contacts'
  if (band === 'partial') return 'Selected partial'
  if (m.kind === 'feed') return 'Send → ' + get(m.to).name
  if (m.kind === 'part') return m.name + ' · Part out'
  if (m.kind === 'pad') return m.name + ' · Pad out'
  if (m.kind === 'amp') return m.name + ' output'
  return m.name
}

function tap(m, band = effectTaps[m.kind]?.[0] ?? '') {
  const name = m.kind === 'feed' ? sendName(m) + ' → ' + get(m.to).name : tapName(m, band)
  const el = icon(
    'Listen to ' + name + ' alone',
    'headphones',
    (e) => {
      if (e.detail === 0) listen(m.id, band) // keyboard and assistive activation
    },
    'icon monitor'
  )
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
  if (!m) return get(s.solo)?.name
  const labelFor = (m) => {
    if (s.band === 'frame') {
      const { row, i } = cycleSelection(m)
      return (
        (val(m, 'cycles').rows.length > 1 ? 'Row ' + (row + 1) + ' · ' : '') + 'Frame ' + (i + 1)
      )
    }
    if (s.band === 'harmonics') {
      const { v } = harmonicSelection(m)
      return (v.i === v.last ? 'Harmonic ' : 'Harmonics ') + harmonicRange(v.i, v.last)
    }
    if (s.band === 'member') {
      const { i } = stackSelection(m)
      return m.name + ' · ' + (i ? 'Voice ' + i : 'Root')
    }
    if (s.band === 'mode') return m.name + ' · ' + (modeSelection(m).i + 1)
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
  const owner = m.kind !== 'part' && m.id !== editor.view.drawingId && part(m.id)
  return [owner?.name, labelFor(m)].filter(Boolean).join(' · ')
}

function showSignal() {
  const s = editor.session
  const m = get(s.monitor) || get(s.solo)
  if (!m) return
  if (m.kind === 'pad') {
    if (m.id !== s.pad) selectPad(m.id)
    return openPart(s.recentPart)
  }
  if (m.kind === 'part') return s.monitor ? openField(m.amp.id, 'level', false) : openPart(m)
  const source = s.band === 'contact' ? contactOwner(m) : m
  open(source.id)
}

function monitorLabel() {
  const slot = $('#monitor')
  if (!slot) return
  const { session: s } = editor
  const m = get(s.monitor),
    solo = get(s.solo)
  slot.hidden = !m && !solo
  if (slot.hidden) {
    slot.replaceChildren()
    return
  }
  const name = m ? monitorName() : 'Solo · ' + solo.name
  const label =
    m && solo
      ? 'Return to solo · ' + solo.name
      : solo
        ? 'Clear solo · ' + solo.name
        : 'Return to mix'
  const show = short(
    'Show ' + name,
    [m && symbol('headphones'), span('', name)],
    showSignal,
    'flat'
  )
  const clear = icon(label, 'close', () => (m ? listen('') : setSolo(s.solo)), 'icon clear-tap')
  slot.replaceChildren(show, clear)
}

function soloAction(b) {
  const active = editor.session.solo === b.id
  return cmd(active ? 'Clear solo' : 'Solo ' + b.name, () => setSolo(b.id))
}

function solo(b) {
  const key = short('Solo ' + b.name, 'S', () => setSolo(b.id), 'solo')
  key.dataset.solo = b.id
  return live(key, (n) => pressed(n, editor.session.solo === b.id))
}

export { setSolo, listen, tap, tapName, monitorLabel, solo, soloAction }
