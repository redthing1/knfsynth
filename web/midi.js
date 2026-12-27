;(function (M) {
  'use strict'
  function midiInput(receiver, request = () => navigator.requestMIDIAccess()) {
    let access,
      enabled = false
    const ports = new Map()

    function connect(input) {
      const send = M.midiPort(input.id, receiver)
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
    }

    async function toggle() {
      access ??= await request()
      enabled = !enabled
      access.onstatechange = enabled ? refresh : null
      refresh()
      if (!enabled) {
        receiver.bend(0)
        receiver.pressure(0)
      }
      return ports.size
    }

    return {
      toggle,
      get enabled() {
        return enabled
      }
    }
  }

  M.midiInput = midiInput
})(KNF.Instruments)
