import { math } from '../../host/wasm/module.js'
import { span } from '../fabric/elements.js'
import { canvas } from '../fabric/plot.js'
import { repeat } from '../model/repeat.js'

function cycle(rule) {
  const count = repeat.accents(rule)
  const times = math.repeatEdges(rule, Math.max(rule.length, count))
  return { rule, times, count }
}

// one turn of each lane. a shorter accent row should finish early,
// even when it will turn several times under the same notes.
export function rhythmPlots(pair) {
  const turns = pair.map(cycle)
  const end = Math.max(...turns.map(({ times }) => times.at(-1)))
  return turns.map(({ rule, times, count }) => {
    const plot = canvas('Notes · Accents', 'rhythm-drawing')
    const notes = []
    const accents = []
    const beats = Array.from(times, (time) => (360 * time) / end)
    plot.trace('step-lines')(beats.map((x) => 'M' + x + ' 5V95').join(''))

    for (let i = 0; i < rule.length; ++i) {
      const gate = repeat.gate(rule, i)
      const { action, gate: length } = rule.grid[i]
      const width = beats[i + 1] - beats[i]
      const gap = Math.min(2, width * 0.1)
      const left = beats[i] + (action === 'tie' ? 0 : gap)
      const right = gate === 'hold' ? beats[i + 1] : left + ((width - gap * 2) * length) / 100
      notes.push(gate === 'silent' ? '' : 'M' + left + ' 14H' + right + 'V39H' + left + 'Z')
    }
    for (let i = 0; i < count; ++i) {
      const gap = Math.min(2, (beats[i + 1] - beats[i]) * 0.1)
      const left = beats[i] + gap
      const top = 94 - (44 * rule.grid[i].accent) / 127
      accents.push('M' + left + ' 94V' + top + 'H' + (beats[i + 1] - gap) + 'V94Z')
    }
    plot.trace('note-gates')(notes.join(''))
    plot.trace('accent-bars')(accents.join(''))
    const step = plot.trace('sounding')
    const level = plot.trace('sounding')
    const paint = (info, id) => {
      const i = info?.steps?.[id]
      const here =
        beats[i] == null ? '' : 'M' + beats[i] + ' 5H' + beats[i + 1] + 'V9H' + beats[i] + 'Z'
      step(notes[i] || here)
      level(accents[info?.accents?.[id]] || '')
    }
    const label = span(
      '',
      span('note-count', rule.length + (rule.length === 1 ? ' step' : ' steps')),
      ' · ',
      span('accent-count', count + (count === 1 ? ' accent' : ' accents')),
      ' · Swing ' + rule.swing + '%'
    )
    return { plot, label, paint }
  })
}

export function hearRhythm(trial, id, bpm) {
  const rule = trial.patch.mods.find((m) => m.id === id)
  const turns = cycle(rule)
  // let short rolls cross their downbeat. holding either plot has no time limit.
  const ms = (turns.times.at(-1) * 60000) / bpm
  trial.listenMs = Math.min(4500, ms * Math.ceil(1200 / ms))
}
