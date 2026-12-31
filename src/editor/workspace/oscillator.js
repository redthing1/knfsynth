import { liveSources } from '../../knf/patch/catalog.js'
import { media } from '../model/material.js'
import { hitSource, oscillatorInputs } from '../model/oscillators.js'
import { editor, signal, soundingPitch, tempo, waveSettings } from './context.js'

export function oscillatorView(owner, m) {
  const { coupled, driven, dry, inputs } = oscillatorInputs(owner, m)

  function read(nodes, info) {
    return nodes.map((node) => {
      const input = waveSettings(node, info)
      if (node.kind === 'take') {
        input.recording = media.frames.get(input.asset.id)
        input.triggerFrom = hitSource(owner, node)?.id
      }
      if (node.modFx?.length) input.modFx = node.modFx.map((fx) => waveSettings(fx, info))
      return input
    })
  }

  function frame(info, raw = false) {
    return {
      tone: waveSettings(m, info),
      inputs: read(raw ? dry : inputs, info),
      rate: editor.audio?.sampleRate || 48000,
      key: soundingPitch(owner, info),
      bpm: tempo(),
      duration: signal(owner.amp, 'duration', info?.controls)
    }
  }
  // The static wave cannot reconstruct a chord being played in another part.
  const receivers = new Set(inputs.filter((n) => liveSources.includes(n.kind)).map((n) => n.id))
  const links = inputs.filter((node) => node.kind === 'wire' && node.to === m.id)
  return { coupled, driven, links, receivers, frame, before: (info) => read(dry, info) }
}
