import { grainRead, orbitRead } from '../../../knf/patch/catalog.js'
import { div, gap, icon, row } from '../../fabric/elements.js'
import { available } from '../../model/assignment.js'
import { listenAlone, listenSettings } from '../../model/choices.js'
import { editor, val } from '../../workspace/context.js'
import { choice, knob, pair } from '../../workspace/controls.js'
import { comparisonKeys } from '../../workspace/model_comparison.js'
import { launchControl } from '../hit_input.js'
import { recordingMenu, replaceRecording } from '../recording.js'
import { flipCut, grainTrigger, recording, sampleFields } from '../take.js'
import { edgePlot } from './edge.js'
import { grainTimePlot } from './time.js'

export function listenSample(s, m, key) {
  if (key === 'all') return { ...listenSettings(s, m, {}), monitor: '', band: '', index: 0 }
  if (key === 'cut') return listenAlone(s, m, { clock: 0 })
  if (key === 'grain')
    return listenAlone(s, m, {
      clock: grainRead,
      gate: 2,
      spray: 0,
      skew: s.val(m, 'gate') ? s.val(m, 'skew') : 50,
      seek: s.val(m, 'seek'),
      size: s.val(m, 'size')
    })
  return listenAlone(s, m, {})
}

function comparisons(m, grains) {
  const options = [
    { key: 'all', text: 'All', label: 'Hear the mix' },
    ...(val(m, 'clock')
      ? [{ key: 'source', text: 'Source', label: 'Hear this source alone' }]
      : []),
    { key: 'cut', text: 'Cut', label: 'Hear the cut once' }
  ]
  if (grains)
    options.push({
      key: 'grain',
      text: '1 grain',
      label: 'Hear one grain at Position without spray'
    })
  return comparisonKeys(options, (key) => listenSample(editor.session, m, key), { sustain: false })
}

export function sampleEditor(m) {
  const s = editor.session
  const mode = val(m, 'clock')
  const grains = mode === grainRead
  const orbit = mode === orbitRead
  const header = row(
    'sample-tools',
    icon('Open audio…', 'folder', () => replaceRecording(m), 'key'),
    recordingMenu(m),
    choice(m, 'clock', { arrows: false, icon: 'down' }),
    grains && launchControl(m),
    flipCut(m),
    gap(),
    comparisons(m, grains)
  )
  const cut = row('sample-cut', pair(m, 'start'), pair(m, 'end'), !orbit && pair(m, 'fade'))
  const file = div('sample-file', cut, recording(m, true))
  const tuning = div('sample-tuning', sampleFields(m))
  const upper = div('sample-range', file, tuning)
  const lower = grains
    ? div('sample-window', grainTimePlot(m))
    : !orbit && div('sample-edges', edgePlot(m, 'start'), edgePlot(m, 'end'))
  const controls = grains
    ? ['seek', 'speed', 'spray', 'size', 'skew', 'density', 'spread']
    : orbit
      ? ['seek', 'orbitSpan']
      : []
  const dials = controls.filter((k) => available(s, m, k)).map((k) => knob(m, k))
  const bottom = row('sample-knobs', dials, gap(), knob(m, 'pan'), knob(m, 'level'))
  const body = div('sample-editor', header, upper, lower, grainTrigger(m), bottom)
  body.dataset.module = m.id
  return body
}
