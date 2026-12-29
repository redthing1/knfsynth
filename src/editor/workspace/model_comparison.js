import { holdChoice, neighbour } from '../fabric/choice_hold.js'
import { exchangeChoice } from '../model/choices.js'
import { auditionVoice, ownAudition } from './audition.js'
import { editor } from './context.js'
import { say } from './messages.js'

// one audition owns the keys for the whole slide. moving between
// buttons never publishes the original graph between candidates.
export function inspectModels(m, kinds, preview) {
  const prepare = (kind) => exchangeChoice(editor.session, m, kind).hear()
  function begin(stop, press) {
    const { session, audio } = editor
    const voice = auditionVoice(audio)
    let kind, candidate
    const release = ownAudition(stop, (info) => {
      if (info && candidate) preview?.(kind, candidate.patch, info)
    })
    return {
      visit(next) {
        if (editor.session !== session || session.pending) return stop()
        try {
          kind = next
          candidate = prepare(kind)
          preview?.(kind, candidate.patch)
          voice.play(candidate, press.shiftKey)
        } catch (error) {
          stop()
          say(error.message)
        }
      },
      finish() {
        release()
        voice.release()
        if (editor.session === session) audio.audition(null)
        preview?.()
      }
    }
  }
  const group = { begin, preview }
  return (button, i, item) => {
    holdChoice(button, kinds[i], group, item?.tool)
    if (item?.trial)
      item.trial.follow = (node) => {
        const other = neighbour(button, node)
        if (other)
          return {
            button: other,
            tool: other.modelChoice.tool,
            candidate: () => prepare(other.modelChoice.kind)
          }
      }
    const tip = editor.session.kit ? 'Change both strokes' : ''
    button.title = [button.title, tip, 'Hold or M to compare'].filter(Boolean).join(' · ')
  }
}
