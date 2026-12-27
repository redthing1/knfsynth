import { div, span, textButton } from '../fabric/elements.js'
import { midi } from '../fabric/parameter.js'
import { editor } from '../workspace/context.js'
import { phrase } from './phrase.js'
import { transport } from './transport.js'

function kit(patch) {
  return patch.pads.map((pad) =>
    div(
      'library-pad',
      span('library-name', pad.name),
      span('library-detail', midi(pad.key)),
      phrase.strikes(patch.seq, pad),
      span('library-detail', pad.main + ' / ' + pad.alt)
    )
  )
}

export function openSound(close) {
  const { session, documents } = editor
  const status = span('library-map')
  const details = div('try-content')
  const accept = textButton('Open', apply)
  const preview = transport(close, accept)
  let choice

  function select(next) {
    choice = next
    if (!choice) {
      details.replaceChildren()
      status.textContent = ''
      preview.select(null, false)
      return
    }

    const { patch, entry } = choice
    const { steps, bpm } = patch.seq
    status.textContent = [entry.bank, entry.category, steps + ' steps', bpm + ' bpm'].join(' · ')
    details.replaceChildren(...(session.kit ? kit(patch) : phrase.layers(patch)))
    preview.select(patch === session.p ? null : patch, true)
  }

  function apply() {
    if (!choice || accept.disabled) return
    try {
      preview.commit(() => documents.activate(choice.entry, choice.side))
    } catch (error) {
      status.textContent = error.message
    }
  }

  return {
    body: [details],
    status,
    secondary: [preview.play, preview.original],
    accept,
    select,
    toggle: preview.toggle,
    dispose: preview.finish,
    enter: apply,
    inspect: () => preview.play.focus()
  }
}
