// a recording can span several audio blocks. releases and stop still reach
// the playing sound immediately while dependent edits wait for the new take.
function delivery(player, report, recycle) {
  const pending = []
  let bend, pressure
  let next = 0,
    offset = 0

  function apply(message) {
    try {
      player.message(message)
    } catch (err) {
      report(err.message)
    }
  }

  function cancel(type, handle) {
    for (let i = next; i < pending.length; i++) {
      const command = pending[i]
      if (command?.type === type && (!handle || command.handle === handle)) pending[i] = null
    }
  }

  function receive(m) {
    if (m.type === 'materials') {
      for (const item of m.items) pending.push({ type: 'recording', item })
      return
    }
    // a preset change retires the old key handles before the new sound is ready.
    if (pending.length && m.type === 'program' && m.restart) apply({ type: 'release' })
    if (!pending.length && m.type !== 'program') return apply(m)
    switch (m.type) {
      case 'panic':
        cancel('loop')
        cancel('on')
        break
      case 'release':
      case 'off':
        cancel('on', m.handle)
        break
      case 'loop':
        cancel('loop')
        if (m.play) {
          pending.push(m)
          return
        }
        break
      case 'bend':
        bend = m
        break
      case 'pressure':
        pressure = m
        break
      case 'focus':
        break
      default:
        pending.push(m)
        return
    }
    apply(m)
  }

  function advance() {
    if (!pending.length) return
    let frames = 65536
    let operations = 32
    let installed = false
    while (next < pending.length && frames && operations-- > 0) {
      const command = pending[next]
      // intermediate graphs can carry phase transfers and note changes.
      // keep their order, but prepare at most one per audio block.
      if (command?.type === 'program') {
        if (installed) return
        installed = true
        apply(command)

        // expression reaches the old sound immediately. a cold start or
        // restart clears it, so restore the latest values before the next key.
        if (bend) apply(bend)
        if (pressure) apply(pressure)
      } else if (command?.type === 'recording') {
        if (installed) return
        const { item } = command
        const length = item[1].samples.length
        const count = Math.min(frames, length - offset)
        frames -= count
        try {
          player.upload(item, offset, count)
          offset += count
          if (offset < length) return
        } catch (err) {
          report(err.message)
        }
        recycle?.(item[1].samples.buffer)
        offset = 0
      } else if (command) apply(command)
      pending[next++] = null
    }
    if (next === pending.length) {
      pending.length = 0
      next = 0
      bend = pressure = null
    }
  }

  return { receive, advance }
}

export { delivery }
