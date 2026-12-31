import { compareChoice, holdChoice, holdSelect, neighbour } from '../fabric/choice_hold.js'
import { exchangeChoice, listenRoute, listenSettings } from '../model/choices.js'
import { auditionVoice, listening, ownAudition } from './audition.js'
import { editor } from './context.js'
import { say } from './messages.js'

export function inspectModels(m, kinds, preview) {
  const prepare = (kind) => exchangeChoice(editor.session, m, kind).hear()
  const tip = editor.session.kit ? 'Change both strokes' : ''
  return inspectCandidates(kinds, prepare, preview, { tip, original: () => m.kind })
}

// The headphones and the names share one set of choices. Holding either
// lets a finger travel down the list without committing an intermediate edit.
export function compareItems(items, loop = listening(), visit) {
  const inspect = inspectCandidates(
    items.map((_, i) => i),
    (i) => {
      visit?.(items[i])
      return items[i].trial.prepare()
    }
  )
  for (const item of items) {
    if (!item.trial || item.inspect) continue
    item.trial.loop = loop
    item.inspect = inspect
  }
  return items
}

export function inspectSettings(m, key, preview, stops) {
  const values = stops ?? editor.session.param(m, key).options.map((_, i) => i)
  const prepare = (value) => listenSettings(editor.session, m, { [key]: value })
  // dragging between stops already owns the press. keep M for listening.
  return inspectCandidates(values, prepare, preview, {
    bind: stops ? compareChoice : holdChoice,
    original: () => editor.session.val(m, key)
  })
}

export function inspectRoutes(links, output) {
  const s = editor.session
  return inspectCandidates(
    links.map((l) => l.id),
    (id) => {
      const link = s.byId.get(id)
      return listenRoute(s, link, output && (output.from || link.from))
    },
    undefined,
    // The graph is unchanged, so the original controls can show the audition.
    { live: true, action: output ? 'hear this target alone' : 'hear this input alone' }
  )
}

// one audition owns the keys for the whole slide. moving between
// buttons never publishes the original graph between candidates.
export function beginComparison(prepare, stop, { preview, live, sustain, alternate } = {}) {
  const { session, audio } = editor
  const voice = auditionVoice(audio)
  let kind, candidate
  const release = ownAudition(
    stop,
    (info) => {
      if (info && candidate) preview?.(kind, candidate.patch, info)
    },
    { live }
  )
  return {
    visit(next) {
      if (editor.session !== session || session.pending) return stop()
      try {
        const keep = sustain && candidate
        kind = next
        candidate = prepare(kind)
        preview?.(kind, candidate.patch)
        if (keep) voice.update(candidate)
        else voice.play(candidate, alternate)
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

export function inspectCandidates(
  kinds,
  prepare,
  preview,
  { tip, bind = holdChoice, action = 'compare', live, original, sustain } = {}
) {
  let listening = false
  function begin(stop, press) {
    const trial = beginComparison(prepare, stop, {
      preview,
      live,
      sustain,
      alternate: press.shiftKey
    })
    listening = true
    return {
      visit: trial.visit,
      finish() {
        listening = false
        trial.finish()
      }
    }
  }
  // a hover can change the drawing between played frames. while
  // listening, only the sound under comparison owns the overlay.
  const group = { begin, original, preview: preview && ((kind) => !listening && preview(kind)) }
  function inspect(button, i, item) {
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
    const gesture = bind === holdChoice ? 'Hold or M' : 'M'
    const back = original ? 'Shift for original' : ''
    button.title = [button.title, tip, gesture + ' to ' + action, back].filter(Boolean).join(' · ')
  }
  if (bind === holdChoice) inspect.picker = holdSelect
  return inspect
}
