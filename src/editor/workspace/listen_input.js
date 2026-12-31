import { detectorEffects, liveSources } from '../../knf/patch/catalog.js'
import { cmd, div, gap, icon, row, span } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { strike } from '../panels/play.js'
import { inputChoice } from '../model/choices.js'
import { receiveInputs } from '../model/receive.js'
import { acceptChoice, audibleItem, endAudition } from './audition.js'
import { editor, get, part, partName } from './context.js'
import { segments } from './controls.js'
import { cancelListen, listen, tap, tapName } from './listening.js'
import { compareItems } from './model_comparison.js'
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
  const streaming = liveSources.includes(m.kind)
  let layers = !s.kit || get(m.listen)?.kind === 'part'
  let mix = editor.playing

  function restore() {
    if (editor.session !== s) return
    cancelListen()
    if (s.monitor !== monitor || s.band !== band) listen(monitor, band)
  }

  function item(id, name) {
    const make = () => inputChoice(s, m, id)
    const option = mix ? audibleItem(name, make) : cmd(name, () => acceptChoice(make))
    option.current = id === m.listen
    if (option.current) option.action = () => {}
    if (!mix && id) {
      option.tool = headphones(get(id))
      option.inspect = (node) => {
        node.dataset.tap = id
      }
    }
    return option
  }

  function show() {
    if (list.isConnected) {
      endAudition()
      restore()
    }
    const inputs = layers ? p.parts : p.pads
    const options = self ? [item(undefined, 'Self'), item('', 'Silence')] : []
    const candidates = streaming ? receiveInputs(p.parts, part(m.id), inputs) : [p.main, ...inputs]
    if (streaming) options.push(item(undefined, 'Disconnected'))
    for (const input of candidates) options.push(item(input.id, inputName(input)))
    if (mix) compareItems(options)
    const focus = Math.max(
      0,
      options.findIndex((o) => o.current)
    )
    entries(list, title, options, { focus, columns: Math.min(3, Math.ceil(options.length / 12)) })
  }

  const header = row(
    'add-as',
    s.kit &&
      segments('Listen to', ['Pads', 'Parts'], layers ? 'Parts' : 'Pads', (name) => {
        layers = name === 'Parts'
        show()
      }),
    gap(),
    segments('Hear', ['Input', 'Mix'], mix ? 'Mix' : 'Input', (name) => {
      mix = name === 'Mix'
      show()
    })
  )
  show()
  showPicker(anchor, title, header, list).addEventListener('close', restore)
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
