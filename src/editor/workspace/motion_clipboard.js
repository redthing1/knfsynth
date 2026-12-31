import { stepSources } from '../../knf/patch/catalog.js'
import { cmd } from '../fabric/elements.js'
import { drawingChoice } from '../model/choices.js'
import { hearSteps } from '../model/row_preview.js'
import { copyMovement } from '../model/movements.js'
import { copy } from '../model/patch.js'
import { stepScale, stepShape, fitShape } from '../model/step_scale.js'
import { input } from '../panels/play.js'
import { audibleItem } from './audition.js'
import { useIn } from './capture.js'
import { clipboard, editor, stepLinks, tempo } from './context.js'
import { say } from './messages.js'

export function previewRow(choice, id) {
  const s = editor.session
  return {
    ...choice,
    hear() {
      const trial = choice.hear()
      return input.idle ? hearSteps(s, trial, id, tempo()) : trial
    }
  }
}

export function rowChoice(m, name, values) {
  const { choice, current } = drawingChoice(editor.session, m, name, values)
  return { current, choice: previewRow(choice, m.id) }
}

function rowScale(m) {
  const { link } = stepLinks(m)
  const scale = link && stepScale(editor.session, link)
  return scale?.idle ? undefined : scale
}

// A full paste reconnects the player. A shape can travel by itself even
// when the original pad or driver isn't in the new instrument.
export function motionClipboard(m, row) {
  const s = editor.session
  const stepped = stepSources.includes(m.kind)
  const scale = stepped && (row ? row.scale : rowScale(m))
  const keep = cmd(row ? 'Copy row' : 'Copy ' + m.name, () => {
    const data = copyMovement(s.p, m.id)
    if (stepped) data.shape = stepShape(m, scale)
    clipboard.motion = data
    say('Copied ' + m.name)
  })
  const items = [keep]
  const data = clipboard.motion
  function paste(name, values) {
    const edit = stepped ? rowChoice(m, name, values) : drawingChoice(s, m, name, values)
    if (!edit.current) items.push(audibleItem(name, () => edit.choice))
  }
  if (stepped && data?.shape && !scale?.idle)
    paste('Paste shape · ' + data.shape.name, fitShape(m.kind, data.shape, scale))
  if (m.kind === 'contour') {
    const replace = useIn(m)
    if (replace) items.push(replace)
    if (data?.source.kind === 'contour')
      paste('Paste curve · ' + data.source.name, { line: copy(data.source.line) })
  }
  return items
}
