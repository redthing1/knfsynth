const recordingBudget = 65536

// recordings and drawings can span several audio blocks. releases and stop
// still reach the playing sound while dependent edits wait for the new one.
function delivery(player, report, recycle) {
  const pending = []
  const releases = []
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

  function cancel(type, openingOnly = false) {
    for (let i = next; i < pending.length; i++) {
      const command = pending[i]
      if (command?.type === type && (!openingOnly || command.startupFrame != null))
        pending[i] = null
    }
  }

  const preparesTable = (m) =>
    m?.type === 'panel' && m.changes.some((c) => c.kind === 'table' && c.drawing)

  function receive(m) {
    if (m.type === 'panic' || m.type === 'release') releases.length = 0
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
      if (m.restart && (pending.length || releases.length)) {
        releases.length = 0
        cancel('on', true)
        apply({ type: 'release' })
      }
      pending.push(m)
      return
    }
    if (m.type === 'on' && m.startupFrame != null) {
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
        cancel('on')
        break
      case 'loop':
        cancel('loop')
        if (m.play) {
          pending.push(m)
          return
        }
        break
      case 'off':
      case 'keyPressure':
      case 'keySustain':
      case 'keyTuning':
        // Preserve a complete tap through startup. During an edit a lifted
        // key must still release the old sound and cancel its queued attack.
        for (let i = pending.length - 1; i >= next; i--) {
          const key = pending[i]
          if (key?.type !== 'on' || key.handle !== m.handle) continue
          if (m.type === 'off' && (m.cut || key.startupFrame == null || m.startupFrame == null)) {
            pending[i] = null
            continue
          }
          key[m.type] = m
          return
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

  function advance(frame = 0) {
    for (let i = releases.length - 1; i >= 0; --i) {
      if (frame < releases[i].at) continue
      apply(releases[i])
      releases[i] = releases[releases.length - 1]
      releases.pop()
    }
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
        if (installed || apply(command, true) === false) return
        installed = true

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
        if (command.off) {
          command.off.at = frame + command.off.startupFrame - command.startupFrame
          releases.push(command.off)
        }
        if (command.keyPressure) apply(command.keyPressure)
        if (command.keyTuning) apply(command.keyTuning)
        if (command.keySustain) apply(command.keySustain)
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
