import { math } from '../../host/wasm/module.js'

// hold and the envelope run in part time. onset and an external key-up stay on the ruler.
export function envelopeTimes(m, value, held) {
  const amp = m.kind === 'amp'
  const wait = value('wait')
  const duration = amp ? value('duration') : 100
  const factor = duration / 100
  const gate = amp ? math.gate(value('length'), value('gate'), held, wait, duration) : held
  return {
    wait,
    a: value('a') * factor,
    d: value('d') * factor,
    s: value('s'),
    r: value('r') * factor,
    curve: value('curve'),
    gate,
    factor
  }
}

export function partClock(age, gate, onset, duration) {
  const factor = duration / 100
  return {
    age: (age - onset) / factor,
    gate: gate == null ? null : Math.max(0, gate - onset) / factor
  }
}

export function scaledTime(session, m, key) {
  if (m.kind === 'amp' && ['a', 'd', 'r', 'length'].includes(key)) {
    return session.val(m, 'duration') / 100
  }
  const sweep =
    (m.kind === 'bank' || m.kind === 'field') && key === 'time' && !session.val(m, 'clock')
  if (sweep || (m.kind === 'pulse' && key === 'motion')) {
    return session.val(session.owners.get(m.id).amp, 'duration') / 100
  }
  return 1
}
