import { detectorEffects, liveSources } from '../../knf/patch/catalog.js'
import { cmd, div, icon, row, span } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { strike } from '../panels/play.js'
import { receiveInputs } from '../model/receive.js'
import { editor, get, part, partName } from './context.js'
import { segments } from './controls.js'
import { cancelListen, listen, tap, tapName } from './listening.js'
import { entries, pickerButton, showPicker } from './module_picker.js'
import { traceListener } from './navigation.js'

const inputName = (m) => (m.kind === 'main' ? tapName(m) : partName(m))

function headphones(input) {
  const control = tap(input)
  const pad = input.kind === 'pad' ? input : get(input.pad)
  if (pad) {
    const play = (e) => {
      if (!editor.playing && !editor.audio?.info?.count) strike(pad, e.shiftKey)
    }
    control.addEventListener('pointerdown', (e) => {
      if (e.isPrimary && !e.button && !e.ctrlKey) play(e)
    })
    control.addEventListener('click', (e) => {
      if (!e.detail) play(e)
    })
  }
  return control
}

function choose(anchor, m, title, self) {
  const s = editor.session
  const { monitor, band, p } = s
  const list = div('')
  const item = (id, name) => ({
    ...cmd(name, () => {
      if (id === m.listen) return
      s.edit(title + ' ' + name, () => {
        if (id == null) delete m.listen
        else m.listen = id
      })
    }),
    current: id === m.listen
  })
  function show(layers) {
    const inputs = layers ? p.parts : p.pads
    const options = self ? [item(undefined, 'Self'), item('', 'Silence')] : []
    const streaming = liveSources.includes(m.kind)
    const candidates = streaming ? receiveInputs(p.parts, part(m.id), inputs) : [p.main, ...inputs]
    if (streaming) options.push(item(undefined, 'Disconnected'))
    for (const input of candidates) {
      const option = item(input.id, inputName(input))
      option.tool = headphones(input)
      option.inspect = (node) => {
        node.dataset.tap = input.id
      }
      options.push(option)
    }
    const focus = Math.max(
      0,
      options.findIndex((o) => o.current)
    )
    entries(list, title, options, { focus, columns: Math.min(3, Math.ceil(options.length / 12)) })
  }
  const layers = !s.kit || get(m.listen)?.kind === 'part'
  const header =
    s.kit &&
    row(
      'add-as',
      segments('Listen to', ['Pads', 'Parts'], layers ? 'Parts' : 'Pads', (name) =>
        show(name === 'Parts')
      )
    )
  show(layers)
  const dialog = showPicker(anchor, title, header, list)
  dialog.addEventListener('close', () => {
    if (editor.session !== s) return
    cancelListen()
    if (s.monitor !== monitor || s.band !== band) listen(monitor, band)
  })
}

export function listenInput(m) {
  const self = detectorEffects.includes(m.kind)
  const selected = get(m.listen)
  const title = self ? 'Listen to' : liveSources.includes(m.kind) ? 'Receive from' : 'Follow'
  const name = selected
    ? inputName(selected)
    : !self
      ? 'Choose input'
      : m.listen === ''
        ? 'Silence'
        : 'Self'
  const pick = pickerButton(
    title + ' · ' + name,
    [span('', name), symbol('down')],
    (anchor) => choose(anchor, m, title, self),
    'select'
  )
  if (!selected) return pick
  const show =
    selected.kind !== 'main' &&
    icon('Show output · ' + name, 'next', () => traceListener(m, selected))
  return [pick, show, !self && headphones(selected)]
}
