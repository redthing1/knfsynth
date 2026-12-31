import { compareChoice, holdChoice, neighbour } from '../fabric/choice_hold.js'
import { exchangeChoice, listenSetting } from '../model/choices.js'
import { auditionVoice, listening, ownAudition } from './audition.js'
import { editor } from './context.js'
import { say } from './messages.js'

export function inspectModels(m, kinds, preview) {
  const prepare = (kind) => exchangeChoice(editor.session, m, kind).hear()
  const tip = editor.session.kit ? 'Change both strokes' : ''
  return inspectCandidates(kinds, prepare, preview, tip)
}

// The headphones and the names share one set of choices. Holding either
// lets a finger travel down the list without committing an intermediate edit.
export function compareItems(items) {
  const loop = listening()
  const inspect = inspectCandidates(
    items.map((_, i) => i),
    (i) => items[i].trial.prepare()
  )
  for (const item of items) {
    if (!item.trial) continue
    item.trial.loop = loop
    item.inspect = inspect
  }
  return items
}

export function inspectSettings(m, key, preview, stops) {
  const values = stops ?? editor.session.param(m, key).options.map((_, i) => i)
  const prepare = (value) => listenSetting(editor.session, m, key, value)
  // dragging between stops already owns the press. keep M for listening.
  return inspectCandidates(values, prepare, preview, '', stops ? compareChoice : holdChoice)
}

// one audition owns the keys for the whole slide. moving between
// buttons never publishes the original graph between candidates.
export function inspectCandidates(kinds, prepare, preview, tip = '', bind = holdChoice) {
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
    bind(button, kinds[i], group, item?.tool)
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
    const hint = bind === holdChoice ? 'Hold or M to compare' : 'M to compare'
    button.title = [button.title, tip, hint].filter(Boolean).join(' · ')
  }
}
