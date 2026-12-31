import { instance } from './module.js'

export function midiPort(port, receiver) {
  const api = instance()
  const actions = [
    (id, key, value, channel) => receiver.press(id, key, value, channel),
    (id) => receiver.release(id),
    (id) => receiver.release(id, true),
    (_, key, value) => receiver.pressure(value),
    (_, key, value) => receiver.bend(value),
    (_, key, value) => receiver.wheel(value),
    (id, _, value) => receiver.keyPressure(id, value),
    (id) => receiver.keyPressure(id, null),
    (id) => receiver.keySustain(id)
  ]
  const output = new Float64Array(api.memory.buffer)
  return (status, first = 0, second = 0) => {
    let offset = api.midi(status, first, second) / 8
    const count = output[offset++]
    for (let i = 0; i < count; i++) {
      const apply = actions[output[offset++]]
      const id = 'midi' + port + '/' + output[offset++]
      apply(id, output[offset++], output[offset++], output[offset++])
    }
  }
}
