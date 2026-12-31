import { liveSources } from '../../knf/patch/catalog.js'
import { math } from '../../host/wasm/module.js'
import { media } from '../model/material.js'
import { hitSource, oscillatorInputs } from '../model/oscillators.js'
import { editor, signal, soundingPitch, tempo, waveSettings } from './context.js'

// follow only the tuning references. other inputs may be playing at
// unrelated pitches, even when they share the same oscillator graph.
export function sourcePitch({ tone, inputs, key }) {
  const base = math.hz(key)
  const pitch = (node) => {
    const parent = node.follows && inputs.find((m) => m.id === node.follows)
    return math.tuned(node, parent ? pitch(parent) : base)
  }
  return pitch(tone)
}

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
    const nodes = read(raw ? dry : inputs, info)
    if (receivers.size)
      for (const node of nodes) if (node.kind === 'wire' && receivers.has(node.from)) node.on = 0
    return {
      tone: waveSettings(m, info),
      inputs: nodes,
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
