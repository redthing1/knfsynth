import { editor, get } from './context.js'
import { say } from './messages.js'

// decoding is asynchronous. keep the edit on the same sound, part and
// stroke, even if the user navigates while the file panel is open.
export async function openAudio(m, file, apply) {
  const session = editor.session
  const scope = session.scopeFor(m)
  const kind = m.kind
  try {
    const clip = await editor.host.files.recording(file)
    if (!clip) return
    if (
      editor.session !== session ||
      session.scopeFor(m) !== scope ||
      get(m.id) !== m ||
      m.kind !== kind
    )
      throw Error('Target changed · choose the file again')
    apply(clip)
  } catch (e) {
    say(e.message)
  }
}

export function audioDrop(plot, load) {
  plot.ondragover = (e) => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    plot.classList.add('drop-file')
  }
  plot.ondragleave = () => plot.classList.remove('drop-file')
  plot.ondrop = (e) => {
    const file = e.dataTransfer.files[0]
    if (!file) return
    e.preventDefault()
    plot.classList.remove('drop-file')
    load(file)
  }
}
