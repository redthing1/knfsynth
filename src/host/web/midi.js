import { midiPort } from '../wasm/midi.js'

function midiInput(receiver, request = () => navigator.requestMIDIAccess()) {
  let access,
    enabled = false
  const ports = new Map()
  const owners = { bend: null, pressure: null, wheel: null }

  function connect(input) {
    // expression is shared, but each control can come from a different keyboard.
    const target = { ...receiver }
    for (const key of Object.keys(owners)) {
      target[key] = (value) => {
        owners[key] = value ? input : null
        receiver[key](value)
      }
    }

    const send = midiPort(input.id, target)
    input.onmidimessage = ({ data }) => {
      if (data.length >= 2) send(data[0], data[1], data[2])
    }
    return () => {
      input.onmidimessage = null
      send(-1)
    }
  }

  function refresh() {
    const inputs = enabled ? new Set(access.inputs.values()) : new Set()
    for (const [input, disconnect] of ports) {
      if (inputs.has(input)) continue
      disconnect()
      ports.delete(input)
    }
    for (const input of inputs) {
      if (!ports.has(input)) ports.set(input, connect(input))
    }
    for (const [key, owner] of Object.entries(owners)) {
      if (!enabled || (owner && !ports.has(owner))) {
        owners[key] = null
        receiver[key](0)
      }
    }
  }

  async function toggle() {
    access ??= await request()
    enabled = !enabled
    access.onstatechange = enabled ? refresh : null
    refresh()
    return ports.size
  }

  return {
    toggle,
    get enabled() {
      return enabled
    }
  }
}

export { midiInput }
