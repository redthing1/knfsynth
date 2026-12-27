;(function (M, U) {
  'use strict'
  const bridge = window.webkit.messageHandlers.knf
  const send = (packet) => bridge.postMessage(packet)
  const host = M.client(U, send)

  KNF.receive = (data) => {
    if (data.error) return U.say(data.error)
    try {
      if (data.devices) return host.devices?.receive(data.devices)
      if (data.switchable && !host.devices) host.devices = M.devices(U, send)
      host.receive(data)
      document.body.dataset.ready = 'yes'
    } catch (error) {
      U.say(error.message)
    }
  }
  host.files = M.fileAccess((name, data) => {
    // both web views carry text packets. keep binary conversion at this boundary.
    const payload =
      typeof data === 'string'
        ? data
        : Array.from(data, (b) => b.toString(16).padStart(2, '0')).join('')
    send('save\n' + name + '\n' + payload)
  })
  host.navigation = {
    replace() {},
    subscribe() {
      send('ready')
      setInterval(() => {
        if (!document.hidden) host.poll()
      }, 1000 / 30)
    }
  }
  U.start(host)
})(KNF.Instruments, KNF.Instruments.UI)
