import { stepSources } from '../../knf/patch/catalog.js'
import { cmd } from '../fabric/elements.js'
import { beatShapeChoice } from '../model/beat_shape.js'
import { drawingChoice } from '../model/choices.js'
import { hearSteps } from '../model/row_preview.js'
import { copyMovement } from '../model/movements.js'
import { copy } from '../model/patch.js'
import { contour } from '../model/contour.js'
import { stepScale } from '../model/step_scale.js'
import { drawRow, sampleCurve, stepShape, fitShape } from '../model/step_shape.js'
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
  const source = data?.source
  if (stepped && !scale?.idle) {
    if (data?.shape) paste('Paste shape · ' + data.shape.name, fitShape(m.kind, data.shape, scale))
    else if (source?.kind === 'contour') {
      const label = contour.loops(source) ? 'Sample loop' : 'Sample curve'
      paste(label + ' · ' + source.name, fitShape(m.kind, sampleCurve(source, m), scale))
    }
  }
  if (m.kind === 'contour') {
    const replace = useIn(m)
    if (replace) items.push(replace)
    if (source?.kind === 'contour')
      paste('Paste curve · ' + source.name, { line: copy(source.line) })
    else if (data?.shape) {
      const line = drawRow(m, data)
      const label = contour.loops(m) ? 'Paste into loop' : 'Paste as curve'
      if (line) paste(label + ' · ' + source.name, { line })
    }
  }
  const edit = beatShapeChoice(s, m)
  if (edit) items.push(audibleItem(edit.name, () => edit.choice))
  return items
}
