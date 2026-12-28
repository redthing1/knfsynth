const modes = [
  { id: 'both', name: 'Send & receive', hint: 'Cuts itself too' },
  { id: 'send', name: 'Send only', hint: 'Cuts other pads' },
  { id: 'receive', name: 'Receive only', hint: 'Other pads cut this' }
]

function mode(pad) {
  return modes.find((item) => item.id === (pad.chokeMode ?? 'both'))
}

function receives(pad) {
  return !pad.choke || mode(pad).id !== 'send'
}

function senders(pads, pad) {
  if (!pad.choke) return [pad]
  return pads.filter((p) => p.choke === pad.choke && mode(p).id !== 'receive')
}

function receiver(pads, pad) {
  if (!pad || receives(pad)) return pad
  return pads.find((p) => p.choke === pad.choke && receives(p))
}

function time(pad) {
  return pad.choke ? 'cutTime' : 'restrike'
}

function suffix(pad) {
  if (!pad.choke) return ''
  const current = mode(pad)
  return ' · Choke ' + pad.choke + (current.id === 'both' ? '' : ' · ' + current.name)
}

function set(pad, group, direction = pad.chokeMode) {
  pad.choke = group
  if (group && direction && direction !== 'both') pad.chokeMode = direction
  else delete pad.chokeMode
}

export const choke = { modes, mode, suffix, set, receives, senders, receiver, time }
