import { math } from '../../host/wasm/module.js'
import { synths, labels, defs } from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { head, panel, row, span, div, gap, pressed, cmd, short, icon } from '../fabric/elements.js'
import { openCommands, openMenu } from '../fabric/menu.js'
import { ms, midi } from '../fabric/parameter.js'
import { canvas, curve } from '../fabric/plot.js'
import { choke } from '../model/choke.js'
import { removePad } from '../model/compose.js'
import { unique, clamp } from '../model/patch.js'
import { copyPad } from '../model/transfer.js'
import { browse } from '../library/browser.js'
import { listenerActions } from '../workspace/actions.js'
import { sendAction } from '../workspace/sends.js'
import { outputAction } from '../workspace/groups.js'
import { choosePad, createPad } from '../workspace/build.js'
import { editor, clipboard } from '../workspace/context.js'
import {
  pair as viewPair,
  power,
  knob,
  choice,
  number,
  drag,
  dragAxis,
  plotField
} from '../workspace/controls.js'
import { playAs } from '../workspace/files.js'
import { solo, soloAction } from '../workspace/listening.js'
import { live, motion } from '../workspace/live.js'
import { ask, say } from '../workspace/messages.js'
import { selectPad } from '../workspace/navigation.js'
import { showDamping } from './damping.js'
import { strike } from './play.js'

function newPad() {
  const list = synths.map((k) => cmd('New · ' + labels[k], () => createPad(k)))
  if (clipboard.pad)
    list.unshift(cmd('Paste ' + clipboard.pad.pad.name, () => createPad(null, clipboard.pad)))
  list.push(cmd('Borrow pad…', () => browse('pad')))
  return list
}

function chokeActions(d) {
  const s = editor.session
  const group = (name) => s.edit('Set choke group', () => choke.set(d, name))
  const choose = cmd('Choke · ' + (d.choke || 'None'), (anchor) => {
    const names = [...new Set(s.p.pads.map((other) => other.choke).filter(Boolean))]
    openCommands(anchor, 'Choke group', [
      cmd('None', () => group(''), d.choke ? '' : 'check'),
      ...names.map((n) => cmd(n, () => group(n), d.choke === n ? 'check' : '')),
      cmd('New group…', () => ask('Choke group', '', group))
    ])
  })
  const response = cmd(
    !choke.receives(d)
      ? 'Damping on receiving pads…'
      : 'Damping · ' + (d.choke ? ms(d.cutTime) : d.restrike ? ms(d.restrike) : 'Let ring'),
    () => showDamping(d)
  )
  if (!d.choke) return [choose, response]

  const current = choke.mode(d)
  const direction = cmd('Direction · ' + current.name, (anchor) =>
    openMenu(anchor, 'Choke direction', choke.modes, choke.modes.indexOf(current), (index) =>
      s.edit('Set choke direction', () => choke.set(d, d.choke, choke.modes[index].id))
    )
  )
  return [choose, direction, response]
}

function renameStroke(d, field) {
  ask('Stroke name', d[field], (text) => {
    if (text === 'Shared' || text === d[field === 'alt' ? 'main' : 'alt']) {
      say('Choose distinct stroke names')
      return
    }
    editor.session.edit('Rename stroke', () => (d[field] = text))
  })
}

export function hasOverrides(key) {
  return Object.keys(editor.session.p.local[key] || {}).length > 0
}

export function restoreStroke(key) {
  editor.session.edit('Restore shared settings', (p) => delete p.local[key])
}

export function strokeActions(d, scope) {
  const field = scope === 'B' ? 'alt' : 'main'
  const key = d.id + scope
  const list = []
  if (editor.session.local !== key) list.push(cmd('Edit ' + d[field], () => selectPad(d.id, scope)))
  list.push(cmd('Rename ' + d[field] + '…', () => renameStroke(d, field)))
  if (hasOverrides(key)) list.push(cmd('Restore shared values', () => restoreStroke(key)))
  return list
}

function padActions(d) {
  const s = editor.session
  const rename = () =>
    ask('Pad name', d.name, (text) => {
      s.edit('Rename pad', (p) => {
        d.name = unique(
          p.pads.filter((t) => t !== d),
          text
        )
      })
    })
  const trigger = () =>
    ask('MIDI trigger · 12–108', d.key.toString(), (text) => {
      const k = Number(text)
      if (!Number.isInteger(k) || k < 12 || k > 108) {
        say('Use a MIDI key between 12 and 108')
        return
      }
      const used = s.p.pads.find((t) => t.key === k)
      if (used) {
        say(midi(k) + ' plays ' + used.name)
        return
      }
      s.edit('Change MIDI trigger', (p) => {
        d.key = k
        for (const e of p.seq.events) if (e.pad === d.id) e.key = k
      })
    })
  const parts = s.p.parts.filter((b) => b.pad === d.id)
  const list = [
    soloAction(d),
    outputAction(parts),
    sendAction(parts),
    ...(editor.host.device ? [] : [cmd('Play ' + d.name + ' in Voice', () => playAs(d))]),
    cmd('Rename ' + d.name + '…', rename),
    cmd('Stroke 1 · ' + d.main, () => renameStroke(d, 'main')),
    cmd('Stroke 2 · ' + d.alt, () => renameStroke(d, 'alt')),
    cmd('MIDI trigger · ' + midi(d.key) + ' (' + d.key + ')', trigger),
    ...chokeActions(d),
    ...listenerActions(d),
    cmd('Copy pad', () => {
      clipboard.pad = copyPad(s.p, d)
      say(d.name + ' copied · paste from + Pad')
    }),
    cmd('Duplicate · share modulation', () =>
      createPad(null, copyPad(s.p, d, { local: true }), true)
    ),
    cmd('Duplicate · independent', () => createPad(null, copyPad(s.p, d, { local: true })))
  ]
  if (s.p.pads.length > 1)
    list.push(
      cmd('Remove ' + d.name + ' and its hits', () => {
        s.edit('Remove pad', (p) => {
          removePad(p, d)
          if (s.pad === d.id) choosePad(p.pads[0])
        })
      })
    )
  return list
}

export function kitStrip(d) {
  const s = editor.session
  const play = icon('Hear ' + d.name, 'right', (e) => strike(d, e.shiftKey), 'icon')
  const name = pressed(
    short('Edit ' + d.name, d.name, () => selectPad(d.id), 'flat mix-name'),
    s.pad === d.id
  )
  const header = head(
    'motion-header',
    power(d),
    name,
    gap(),
    solo(d),
    menu(d.name + ' settings', () => padActions(d), '', 'plain')
  )
  const level = knob(d, 'level'),
    pan = knob(d, 'pan')
  const pair = row(
    'tune-pad',
    play,
    span('key-name', 'In ' + d.key),
    gap(),
    span('root-name', 'Root'),
    number(d, 'note', { arrows: true })
  )
  const ch = panel('kit-strip', header, row('pad-rotaries', level, pan), pair)
  ch.dataset.module = d.id
  if (d.choke) ch.title = d.name + choke.suffix(d)
  live(ch, (b) => b.classList.toggle('quiet-pad', !d.on || !s.inSolo(d)))
  return ch
}

function mixer() {
  const { pads, main } = editor.session.p
  return div('motions mixer', pads.map(kitStrip), velocityPanel(main))
}

function playerControl(plot, output, key) {
  plotField(plot, output, () => key)
  return row('player-content', plot, knob(output, key))
}

function velocityPanel(output) {
  const plot = canvas('Velocity response', 'touch')
  const path = plot.trace()
  const position = (v) => 0.92 - 0.82 * math.touch(v, output.velocity, output.floor)
  live(plot, () => path(curve(130, position)))
  const playing = plot.handle('Velocity', 'node')
  playing(-1, 0)
  motion(plot, (i) => {
    const v = i?.x?.velocity
    playing(v ?? -1, v == null ? 0 : position(v))
  })
  drag(
    plot,
    'Velocity to level',
    () => true,
    (q) => editor.session.update(output, 'velocity', (q.y - 0.5) * -200)
  )
  return panel(
    'player-block',
    head('motion-header', 'Velocity → Level', gap(), viewPair(output, 'floor', 'Floor')),
    playerControl(plot, output, 'velocity')
  )
}

function transition(output, key) {
  const poly = key === 'restrike'
  const limit = defs.main[key].max
  const title = poly
    ? 'Fade repeated notes · 0 lets them ring'
    : 'Overlapping keys · Time ↔ · Snap ↕'
  const plot = canvas(title, key)
  if (poly) plot.trace('base-line')('M72 96L75 16H360')
  const line = plot.trace()
  live(plot, () => {
    const duration = output[key]
    const end = 72 + 270 * Math.sqrt(duration / limit)
    if (poly) {
      line(duration ? 'M0 40H72L' + end + ' 95' : 'M0 40H360')
      plot.text(duration ? ms(duration) + ' fade' : 'Same key · let ring')
    } else {
      const snap = output.glideSnap
      const shape = snap === 100 ? 'Semitones' : snap ? Math.round(snap) + '% snap' : 'Smooth'
      line(
        duration && snap
          ? curve(240, (x) => 0.81 - 0.09 * math.glideKey((360 * x - 72) / (end - 72), 7, snap))
          : 'M0 81H72L' + end + ' 18H360'
      )
      plot.text(duration ? ms(duration) + ' · ' + shape : 'No glide')
    }
  })
  const controls = playerControl(plot, output, key)
  if (poly) {
    drag(
      plot,
      'Same-key fade',
      () => true,
      (q) => editor.session.update(output, key, limit * clamp((q.x - 0.2) / 0.75) ** 2)
    )
    controls.append(
      live(knob(output, 'cutAt', 'Full cut'), (n) => {
        n.hidden = !output.restrike
      })
    )
  } else {
    dragAxis(plot, output, 'Glide', key, 'glideSnap')
    controls.append(knob(output, 'glideSnap'))
  }
  return live(controls, (n) => {
    n.hidden = poly !== (output.mode === 0)
  })
}

function keys() {
  const output = editor.session.p.main
  const mode = choice(output, 'mode', { group: true })
  const left = panel(
    'player-block',
    head('motion-header', 'Keys', gap(), mode),
    transition(output, 'restrike'),
    transition(output, 'glide')
  )
  const right = panel(
    'player-block play-mode',
    head('motion-header', 'Instrument', gap(), viewPair(output, 'voices', 'Voices', true)),
    row('player-content', knob(output, 'tune'), knob(output, 'stereo'), knob(output, 'level'))
  )
  return div('motions player', left, velocityPanel(output), right)
}

export { newPad, padActions, mixer, keys as playingControls }
