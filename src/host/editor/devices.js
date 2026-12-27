import { openMenu } from '../../editor/fabric/input.js'
import { symbol } from '../../editor/fabric/symbols.js'
import { short, pressed, span } from '../../editor/fabric/elements.js'
import { live, refresh } from '../../editor/workspace/live.js'
import { say } from '../../editor/workspace/messages.js'

function devices(send) {
  let state = {}
  let pending
  const titles = {
    output: 'Audio output',
    input: 'MIDI input',
    buffer: 'Output buffer'
  }

  function request(menu, anchor) {
    pending = { menu, anchor }
    send('devices ' + menu)
  }

  function menuButton(type, label, style) {
    const button = short(titles[type], label, () => request(type, button), 'flat ' + style)
    button.setAttribute('aria-haspopup', 'listbox')
    button.setAttribute('aria-expanded', 'false')
    return button
  }

  function output() {
    const button = menuButton('output', '', 'audio-port')
    const label = span('port-label')
    button.append(label, symbol('down'))
    return live(button, () => {
      const text = state.audio === false ? 'Offline' : 'Output'
      if (label.textContent !== text) label.textContent = text
      button.title = 'Audio output · ' + (state.frames || '…') + ' frames'
      button.classList.toggle('offline', state.audio === false)
    })
  }

  function input() {
    const button = menuButton('input', 'MIDI', 'midi')
    return live(button, () => pressed(button, !!state.midi))
  }

  function receive(info) {
    state = info
    refresh()
    if (!info.ok) return say('Could not open this device')
    if (!info.menu || info.menu !== pending?.menu) return
    const { menu, anchor } = pending
    pending = null
    if (!anchor.isConnected) return

    const names = info.names.map((name) => ({ name }))
    if (menu === 'input' && names.length === 1) return say('No MIDI inputs found')
    if (menu === 'output') names.push({ name: 'Buffer · ' + info.frames + ' frames  ›' })
    openMenu(anchor, titles[menu], names, info.selected, (index) => {
      if (index === info.names.length) request('buffer', anchor)
      else send('devices ' + menu + ' ' + index)
    })
  }

  send('devices status')
  return { input, output, receive }
}

export { devices }
