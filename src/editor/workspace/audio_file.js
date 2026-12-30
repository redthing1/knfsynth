import { editor, get } from './context.js'
import { say } from './messages.js'

// decoding is asynchronous. keep the edit on the same sound, part and
// stroke, even if the user navigates while the file panel is open.
export async function openAudio(
  m,
  file,
  apply,
  { read = editor.host.files.recording, choose } = {}
) {
  const session = editor.session
  const scope = session.scopeFor(m)
  const kind = m.kind
  try {
    const check = () => {
      if (
        editor.session !== session ||
        session.scopeFor(m) !== scope ||
        get(m.id) !== m ||
        m.kind !== kind
      )
        throw Error('Target changed · choose the file again')
    }
    const clip = await read(file)
    if (!clip) return
    check()
    if (!choose) return apply(clip)
    const choice = await choose(clip)
    if (choice) {
      check()
      apply(choice)
    }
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
    plot.classList.remove('drop-file')
    const file = editor.host.files.droppedFile(e.dataTransfer)
    if (!file || editor.host.files.isPatch(file)) return
    e.preventDefault()
    load(file)
  }
}
