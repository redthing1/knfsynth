import { openCommands } from '../../fabric/menu.js'
import { freq } from '../../fabric/parameter.js'
import { editor, part, signal, soundingPitch } from '../../workspace/context.js'
import { say } from '../../workspace/messages.js'
import { showParam, read } from '../../workspace/readout.js'
import { frequencyAt, frequencyPosition, pitchAt, pitchOffset } from '../../model/spectrum.js'

function pitchActions(controls, hz, combined, measured) {
  const actions = []
  for (const [i, field] of controls.entries()) {
    const value = pitchAt(field, hz, measured?.get(field))
    if (value === undefined) continue
    let label = field.name
    if (combined) label = i + 1 + ' · ' + field.node.name
    else if (field.node.kind === 'mesh' && field.key === 'tune') label = 'A · All lines'
    actions.push({
      name: 'Set ' + label,
      hint:
        field.unit === 'Hz' && Math.abs(hz - value) < 0.05
          ? freq(hz)
          : field.format(value) + ' → ' + freq(hz),
      action() {
        field.set(value)
        showParam(field)
      }
    })
  }
  return actions
}

export function placeFrequency(plot, pitches, combined, frame) {
  const actions = (hz) => pitchActions(pitches(), hz, combined, frame()?.pitches)
  let listening
  plot.plotActions = (_, point) => {
    if (!plot.classList.contains('measuring')) return []
    const box = plot.getBoundingClientRect()
    const heard = plot.hasAttribute('data-heard') && listening
    const hz = heard || frequencyAt((point.x - box.left) / box.width)
    return actions(hz)
  }
  return {
    capture(info) {
      const measured = new Map()
      for (const field of pitches()) {
        const m = field.node
        const note = soundingPitch(part(m.id), info)
        measured.set(
          field,
          pitchOffset(field, note, (k) => signal(m, k, info.controls))
        )
      }
      return measured
    },
    select(hz) {
      listening = hz
      const fields = pitches()
      if (fields.length === 1) {
        const [target] = actions(hz)
        read(fields[0].name, target ? target.hint + ' ↵' : 'Out of range')
      }
    },
    accept(hz) {
      if (!plot.isConnected || editor.session.pending) return
      const targets = actions(hz)
      if (!targets.length) return say(freq(hz) + ' is outside the pitch range')
      if (targets.length === 1 && pitches().length === 1) return targets[0].action()
      const box = plot.getBoundingClientRect()
      openCommands(plot, freq(hz), targets, {
        x: box.left + box.width * frequencyPosition(hz),
        y: box.top + box.height / 2
      })
    }
  }
}
