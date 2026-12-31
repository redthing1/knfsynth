import { stepCells } from '../../../knf/patch/catalog.js'
import { cmd } from '../../fabric/elements.js'
import { followedContacts } from '../../model/hit_pattern.js'
import { clamp } from '../../model/patch.js'
import { stepScale } from '../../model/step_scale.js'
import { editor, hitTargets, stepLinks } from '../../workspace/context.js'
import { open, editInput, openDrawing } from '../../workspace/navigation.js'
import { name, select } from './state.js'

export function markName(m, indices) {
  return indices.length === 1 ? name(m, indices[0]) : indices.length + ' contacts'
}

export function editMarks(m, indices) {
  return cmd('Edit ' + markName(m, indices), () => {
    select(m, indices)
    openDrawing(m)
  })
}

export function markMenu(plot, m, nearest) {
  plot.plotActions = (_, point) => {
    const { left, top, width, height } = plot.getBoundingClientRect()
    const i = nearest((point.x - left) / width, (point.y - top) / height)
    return [editMarks(m, [i]), ...editSteps(m, i)]
  }
}

// The drawing and the Steps panel use the same destination and units.
export function editSteps(m, i) {
  const { session: s, view } = editor
  const actions = []
  for (const row of hitTargets(m)) {
    const map = followedContacts(s, row)
    if (!map) continue
    const step = map.steps.findIndex((indices) => indices.includes(i))
    if (step < 0) continue
    const { link } = stepLinks(row, view.together?.links)
    const scale = link && stepScale(s, link)
    const key = stepCells[step]
    const hint = scale
      ? (scale.idle ?? scale.format(clamp(scale.read(row[key]), -100, 100)))
      : s.param(row, key).format()
    actions.push({
      name: 'Edit ' + row.name + ' · ' + (step + 1),
      hint,
      action() {
        select(m, i)
        if (!view.together?.ids.includes(row.id)) editInput(link?.id ?? row.id)
        open(row.id, true)
      }
    })
  }
  return actions
}
