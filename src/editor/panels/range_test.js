import { number } from '../fabric/controls.js'
import { div, span, row, pressed, $$, short, icon } from '../fabric/elements.js'
import { Parameter, midi } from '../fabric/parameter.js'
import { notes } from '../model/notes.js'
import { ranges } from '../model/ranges.js'
import { editor } from '../workspace/context.js'
import { live } from '../workspace/live.js'
import { poke } from './play.js'

// A hand strike and a click on the ruler both come back through strike.
// Leave playback to the live cursors so the test stays repeatable.
export function rangeTest(d) {
  const { session: s, view: v } = editor
  const followers = []
  const note = () => ({ key: s.padData?.key ?? v.rangeNote ?? v.note, velocity: v.rangeVel })

  function play(value, key = d.key) {
    const current = note()
    if (value != null) current[key ? 'key' : 'velocity'] = value
    poke(current.key, {
      v: current.velocity,
      alt: s.scope === 'B',
      pad: s.local ? s.pad : ''
    })
  }

  function strike(hit) {
    if (!ranges.accepts(s, hit)) return
    if (!s.kit) v.rangeNote = hit.key
    v.rangeVel = hit.velocity
    for (const paint of followers) paint(hit)
  }

  return { note, play, strike, follow: (paint) => followers.push(paint) }
}

function testField(test, key) {
  const name = key ? 'Key' : 'Velocity'
  const prop = key ? 'key' : 'velocity'
  const field = new Parameter({
    name,
    min: key ? 0 : 1,
    max: 127,
    step: 1,
    initial: test.note()[prop],
    ...(key && { parse: notes.entry(), format: midi }),
    change: (p) => test.play(p.value, key)
  })
  const pick = number(field, { arrows: true })
  const control = row('zone-input', span('zone-audition', name), pick)
  test.follow((note) => {
    if (!field.editing) field.set(note[prop], true)
  })
  return control
}

export function testBar(d, test) {
  const group = div('zone-comparisons')
  const check = icon('Play test note', 'right', () => test.play(), 'key')
  const keys = !editor.session.kit && testField(test, true)
  const velocity = testField(test, false)
  const bar = row('zone-tests', check, keys, velocity, group)
  const select = (note) => {
    const value = d.key ? note.key : note.velocity
    for (const btn of $$('button', group)) pressed(btn, btn.textContent === d.label(value))
  }
  test.follow(select)
  let last = ''
  live(group, () => {
    const values = ranges.thresholds(editor.session, d)
    const signature = values.join(',')
    if (signature !== last) {
      last = signature
      const button = (v) =>
        short(
          'Play ' + (d.key ? 'key ' : 'velocity ') + d.label(v),
          d.label(v),
          () => test.play(v),
          'key'
        )
      const runs = []
      for (const v of values) {
        const previous = runs.at(-1)
        if (previous?.at(-1) === v - 1) previous.push(v)
        else runs.push([v - 1, v])
      }
      group.replaceChildren(...runs.map((run) => row('zone-run', run.map(button))))
    }
    select(test.note())
  })
  return bar
}
