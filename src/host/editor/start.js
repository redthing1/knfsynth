import { editor } from '../../editor/workspace/context.js'
import { openFile } from '../../editor/workspace/files.js'
import { start as open, dismissPreview } from '../../editor/workspace/app.js'
import { refresh } from '../../editor/workspace/live.js'
import { say } from '../../editor/workspace/messages.js'
import { installLibrary } from '../../editor/model/library.js'
import { fileAccess } from '../files.js'
import { client } from './client.js'
import { devices } from './devices.js'

export { engine } from '../wasm/module.js'
export let receive

export async function start(bank) {
  // the typeface is embedded. finish loading it before WebKit lays out every
  // control, otherwise the fallback metrics force a second layout.
  const fonts = Array.from(document.fonts, (face) => face.load())
  installLibrary(bank)
  await Promise.allSettled(fonts)
  const webview = window.chrome?.webview
  const bridge = webview ?? window.webkit.messageHandlers.knf
  const send = (packet) => bridge.postMessage(packet)
  const host = client({ editor, dismissPreview, refresh }, send)

  let readPreferences
  host.preferences = {
    subscribe(read) {
      readPreferences = read
      const load = () => send('preferences')
      window.addEventListener('focus', load)
      load()
    },
    write(name, value) {
      send('preference\n' + name + '=' + value)
      return true
    }
  }

  receive = (data) => {
    if (data.preferences) return readPreferences(data.preferences)
    if (data.error) return say(data.error)
    try {
      if (typeof data.patchDrop === 'string') return openFile(data.patchDrop)
      if (data.devices) return host.devices?.receive(data.devices)
      if (data.switchable && !host.devices) host.devices = devices(send)
      host.receive(data)
      document.body.dataset.ready = 'yes'
    } catch (error) {
      say(error.message)
    }
  }
  webview?.addEventListener('message', (event) => receive(event.data))
  host.files = fileAccess((name, data) => {
    // both web views carry text packets. keep binary conversion at this boundary.
    const payload =
      typeof data === 'string'
        ? data
        : Array.from(data, (b) => b.toString(16).padStart(2, '0')).join('')
    send('save\n' + name + '\n' + payload)
  })
  // wait until the whole gesture (including its click and any commit) finishes.
  let scheduled = false
  function navigation() {
    if (scheduled) return
    scheduled = true
    setTimeout(() => {
      scheduled = false
      host.rememberView()
    }, 0)
  }
  for (const event of ['pointerup', 'click', 'keyup'])
    window.addEventListener(event, navigation, true)

  host.navigation = {
    replace: navigation,
    subscribe() {
      send('ready')
      setInterval(() => {
        if (!document.hidden) host.poll()
      }, 1000 / 30)
    }
  }
  open(host)
}
