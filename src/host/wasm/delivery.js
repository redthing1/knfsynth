const recordingBudget = 65536

// recordings and drawings can span several audio blocks. releases and stop
// still reach the playing sound while dependent edits wait for the new one.
function delivery(player, report, recycle) {
  const pending = []
  const expression = { bend: null, pressure: null, wheel: null }
  let next = 0,
    offset = 0

  function apply(message, realtime = false) {
    try {
      return player.message(message, realtime)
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

  const preparesTable = (m) =>
    m?.type === 'panel' && m.changes.some((c) => c.kind === 'table' && c.drawing)

  function receive(m) {
    if (m.type === 'prepared') return apply(m)
    if (preparesTable(m)) {
      pending.push(m)
      return
    }
    if (m.type === 'materials') {
      for (const item of m.items) pending.push({ type: 'recording', item })
      return
    }
    if (m.type === 'program') {
      if (m.batches) {
        const { batches, ...sound } = m
        for (const data of batches) pending.push({ type: 'drawings', data })
        m = sound
      }
      // a preset change retires the old key handles before the new sound is ready.
      if (pending.length && m.restart) apply({ type: 'release' })
      pending.push(m)
      return
    }
    if (!pending.length) return apply(m)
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
      case 'keyPressure':
      case 'keyTuning':
        // a held key responds immediately. an attack waiting for a drawing
        // only needs the last finger position before it sounds.
        for (let i = pending.length - 1; i >= next; i--) {
          const key = pending[i]
          if (key?.type === 'on' && key.handle === m.handle) {
            key[m.type] = m
            return
          }
        }
        break
      case 'bend':
      case 'pressure':
      case 'wheel':
        expression[m.type] = m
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
    let frames = recordingBudget
    let operations = 32
    let installed = false
    while (next < pending.length && frames && operations-- > 0) {
      const command = pending[next]
      // intermediate graphs can carry phase transfers and note changes.
      // keep their order, but prepare at most one per audio block.
      if (command?.type === 'drawings' || preparesTable(command)) {
        if (installed || frames !== recordingBudget) return
        if (apply(command, true) === false) return
        operations = 0
      } else if (command?.type === 'program') {
        if (installed) return
        installed = true
        apply(command)

        // expression reaches the old sound immediately. a cold start or
        // restart clears it, so restore the latest values before the next key.
        for (const type in expression) if (expression[type]) apply(expression[type])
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
      } else if (command) {
        apply(command)
        if (command.keyPressure) apply(command.keyPressure)
        if (command.keyTuning) apply(command.keyTuning)
      }
      pending[next++] = null
    }
    if (next === pending.length) {
      pending.length = 0
      next = 0
      for (const type in expression) expression[type] = null
    }
  }

  return { receive, advance }
}

export { delivery }
