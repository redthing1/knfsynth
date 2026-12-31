import { compareChoice } from '../../fabric/choice_hold.js'
import { $, row, span } from '../../fabric/elements.js'
import { clamp } from '../../model/patch.js'
import { listenFixed, listenSettings } from '../../model/choices.js'
import { audition } from '../../workspace/audition.js'
import { editor, param, signal } from '../../workspace/context.js'
import { pair, plotField } from '../../workspace/controls.js'
import { motion } from '../../workspace/live.js'
import { say } from '../../workspace/messages.js'
import { inspectCandidates } from '../../workspace/model_comparison.js'
import { read } from '../../workspace/readout.js'

export function holdPeak() {
  let peak = 0,
    at = 0
  // a pluck can be over in a single frame. let the peak fall away after 100 ms.
  return (info, level) => {
    const elapsed = info.seconds - at
    // don't let the full drive mask a quieter trial.
    const fall = info.preview ? 9 : 2.5
    const held = elapsed < 0 ? 0 : peak - fall * Math.max(0, elapsed - 0.1)
    if (level >= held) {
      peak = level
      at = info.seconds
    }
    return Math.max(level, held)
  }
}

function attenuation(m, label, key, description, range = 24) {
  const meter = span('saturation')
  label.title = description + ' · 0–' + range + ' dB'
  label.classList.add('pre-gain')
  label.append(meter)
  const hold = holdPeak()
  return motion(label, (info) => {
    // give light compression some travel on the short scale.
    const loss = Math.sqrt(clamp((info[key]?.[m.id] || 0) / range))
    meter.style.width = Math.round(100 * hold(info, loss)) + '%'
  })
}

export function loopMeter(m, control) {
  attenuation(m, $('.kf-caption', control), 'loss', 'Peak attenuation in the return', 30)
}

export function circuitMeters(m) {
  const junction = m.kind === 'junction'
  return row(
    'filter-loss',
    attenuation(
      m,
      span('', 'Out'),
      'loss',
      junction ? 'Limiting at the return amplifier' : 'Attenuation at the output tap'
    ),
    junction
      ? attenuation(m, span('', 'Load'), 'cells', 'Shared current between the two arms', 8)
      : attenuation(
          m,
          span('', 'Loop'),
          'cells',
          'Strongest attenuation between stages or in the feedback loop'
        )
  )
}

// a tap plays the same passage with one stage at minimum. keep the
// other stages and their modulation in the circuit for a fair comparison.
export function driveStages(m) {
  const s = editor.session
  const keys = 'cells' in m ? ['push', 'cells'] : ['push']
  const lossField = (key) => (key === 'cells' ? 'cells' : 'loss')

  function describe(key) {
    const p = param(m, key)
    const level = span('')
    read(m.name + ' · ' + p.name, level, undefined, (info) => {
      const input = p.format(signal(m, key, info.controls))
      const loss = info[lossField(key)]?.[m.id] || 0
      const text = input + ' · Loss ' + loss.toFixed(1) + ' dB'
      if (level.textContent !== text) level.textContent = text
    })
  }

  function hear(key) {
    if (key === 'saved') return listenSettings(s, m, {})
    describe(key)
    return listenFixed(s, m, { [key]: param(m, key).min })
  }

  const inspect = inspectCandidates(keys, hear, undefined, {
    original: () => 'saved',
    bind: compareChoice,
    action: 'compare stages',
    sustain: !s.kit,
    live: true
  })
  return keys.map((key, i) => {
    const p = param(m, key)
    const cells = key === 'cells'
    const label = 'Hear ' + p.name + ' at ' + p.format(p.min)
    const trial = audition(
      () => hear(key),
      (error) => say(error.message),
      label,
      { style: 'stage-probe', text: p.name }
    )
    trial.live = true
    const button = trial.button
    inspect(button, i, { trial, tool: button })
    plotField(button, m, () => key)

    const control = pair(m, key, button)
    $('.kf-number', control).dataset.probe = p.format(p.min)
    const meter = $('.pair-name', control)
    const description = cells ? 'Peak attenuation between stages' : 'Peak attenuation at the input'
    attenuation(m, meter, lossField(key), description, cells ? 16 : 24)

    button.addEventListener('pointerenter', () => describe(key))
    button.addEventListener('focus', () => describe(key))
    return control
  })
}
