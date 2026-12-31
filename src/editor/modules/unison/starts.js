import { defs, stackVoices } from '../../../knf/patch/catalog.js'
import { cmd, div, gap, row, short, span, pressed } from '../../fabric/elements.js'
import { onContext, openCommands } from '../../fabric/menu.js'
import { fmt } from '../../fabric/parameter.js'
import { hasLevel } from '../../model/assignment.js'
import { stackField } from '../../model/stack.js'
import {
  arrangeStarts,
  keepStarts,
  lastStarts,
  startValue,
  startVoices
} from '../../model/starts.js'
import { editor, stackSelection, val } from '../../workspace/context.js'
import { fader, number } from '../../workspace/controls.js'
import { listenAcross } from '../../workspace/listen_path.js'
import { followSelection, tap } from '../../workspace/listening.js'
import { live, motion, refresh } from '../../workspace/live.js'
import { openField } from '../../workspace/navigation.js'

const labels = { main: 'Wave', side: 'Double', sub: 'Divide' }
const levels = { side: 'width', sub: 'sub' }

export function startMenu(node, m, point, clock, reveal) {
  const s = editor.session
  const state = stackSelection(m)
  const voices = startVoices(val(m, 'unison'))
  const selected = voices.find((v) => v.slot === state?.i) ?? voices[Math.floor(voices.length / 2)]
  clock ??= state?.clock ?? 'main'
  if (!defs[m.kind][selected.starts[clock]]) clock = 'main'
  const label = labels[clock]
  const actions = []
  function change(name, mode) {
    actions.push(
      cmd(name, () => {
        arrangeStarts(s, m, clock, selected, mode)
        reveal?.()
      })
    )
  }
  if (!val(m, 'restart')) {
    if (voices.length > 1) {
      change('Align to ' + selected.name, 'Align')
      change('Space evenly', 'Space')
    }
    change('Reset ' + label.toLowerCase() + ' starts', 'Reset')
  } else {
    const played = lastStarts(s, m)
    if (played)
      actions.push(
        cmd('Keep played starts', () => {
          keepStarts(s, m, played)
          reveal?.()
        })
      )
    actions.push(
      cmd('Use reset starts', () => {
        s.update(m, 'restart', 0)
        reveal?.()
      })
    )
  }
  const key = levels[clock]
  if (key) actions.push(cmd('Show ' + label, () => openField(m.id, key)))
  return openCommands(node, label, actions, point)
}

export function stackStarts(m, start) {
  const s = editor.session
  const phones = tap(m, 'member')
  const caption = span('wave-member')
  const lines = div('stack-lines')
  lines.dataset.row = 'start'

  let captured
  const keep = short('Keep played starts and switch to Reset', 'Keep', (e) =>
    keepStarts(s, m, e.detail && captured ? captured : lastStarts(s, m))
  )
  // A second strike can arrive between pointer down and up.
  keep.addEventListener('pointerdown', () => {
    captured = lastStarts(s, m)
  })
  const arrange = short('Arrange starting phases', 'Arrange', () => startMenu(arrange, m))
  const scale = div(
    'display stack-starts',
    lines,
    row('wave-selection', phones, caption, gap(), keep, arrange)
  )

  let voices, selected, clock, fixed, latest
  onContext(lines, (node, point) => {
    if (!node.closest('[data-control]')) return startMenu(lines, m, point)
  })
  const rows = []
  for (const [id, title] of Object.entries(labels)) {
    if (!defs[m.kind][stackVoices[0].starts[id]]) continue
    const button = short('Show ' + title.toLowerCase() + ' starts', title, () => display(id))
    onContext(button, (_, point) => startMenu(button, m, point, id, () => display(id)))
    const key = levels[id]
    if (key)
      live(button, (label) => {
        const active = hasLevel(s, m, key) || s.p.automation?.includes(m.id + '.' + key)
        const text = active ? title : title + ' off'
        if (label.textContent === text) return
        label.textContent = text
        label.title = active
          ? 'Show ' + title.toLowerCase() + ' starts'
          : 'Raise ' + title + ' to hear these starts'
        label.setAttribute('aria-label', label.title)
      })
    const value = div('stack-number')
    const field = row('pair stack-field', button, value)
    value.addEventListener('pointerdown', () => display(id))
    value.addEventListener('focusin', () => display(id))
    rows.push({ id, button, value, field, reading: span('stack-fixed') })
  }

  function paint(played) {
    latest = played
    keep.disabled = !played
    caption.textContent = fixed || played ? selected.name : 'Play a note'
    for (const entry of rows) {
      const { id, value, reading } = entry
      const key = fixed ? selected.starts[id] : ''
      if (key !== entry.key) {
        entry.key = key
        value.replaceChildren(fixed ? number(m, key) : reading)
      }
      if (!fixed)
        reading.textContent = played ? fmt(startValue(played, selected, id), 2) + ' %' : '–'
    }
    for (const [i, voice] of voices.entries()) {
      const cell = lines.children[i]
      cell.classList.toggle('chosen', voice === selected)
      if (!fixed) {
        const level = played ? startValue(played, voice, clock) : 0
        cell.style.setProperty('--kf-pos', level + '%')
      }
    }
    lines.classList.toggle('waiting', !fixed && !played)
  }

  function select(voice) {
    if (!voice || selected === voice) return
    selected = voice
    stackSelection(m).i = voice.slot
    paint(latest)
    followSelection(m, 'member')
    refresh()
  }

  function display(id, force = false) {
    if (!force && clock === id) return
    clock = id
    stackSelection(m).clock = id
    for (const entry of rows) pressed(entry.button, entry.id === id)
    const cells = voices.map((voice) => {
      const key = voice.starts[clock]
      const cell = fixed
        ? fader(m, key, { caption: '', relative: true })
        : short(
            'Select ' + voice.name,
            span('kf-fader', span('kf-rail')),
            () => select(voice),
            'setting start-meter'
          )
      cell.addEventListener('pointerdown', () => select(voice))
      cell.addEventListener('focusin', () => select(voice))
      if (voices.length > 1)
        listenAcross(cell, m, 'member', {
          value: voice,
          current: () => selected,
          select,
          order: () => voices
        })
      return cell
    })
    lines.replaceChildren(...cells)
    paint(fixed ? null : lastStarts(s, m))
    refresh()
  }

  function show(key, entering = false) {
    const members = startVoices(val(m, 'unison'))
    const reset = !val(m, 'restart')
    if (!entering && members === voices && fixed === reset) return
    const state = stackSelection(m)
    const target = stackField(key)
    const voice = target?.voice ?? stackVoices[state.i]
    selected = members.includes(voice) ? voice : members[Math.floor(members.length / 2)]
    state.i = selected.slot
    voices = members
    fixed = reset
    phones.hidden = voices.length === 1
    keep.hidden = fixed
    arrange.hidden = !fixed
    const id = target?.clock ?? state.clock
    display(rows.some((entry) => entry.id === id) ? id : 'main', true)
  }

  live(scale, () => {
    if (!scale.hidden) show()
  })
  motion(scale, () => {
    if (scale.hidden || fixed) return
    const played = lastStarts(s, m)
    if (played !== latest) paint(played)
  })

  return {
    scale,
    controls: [start, ...rows.map(({ field }) => field)],
    show: (key) => show(key, true)
  }
}
