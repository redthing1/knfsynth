import { cmd, gap, icon, row, short, span } from '../../fabric/elements.js'
import { harmonicRange } from '../../model/harmonics.js'
import { separated } from '../../model/outlets.js'
import { editor, harmonicSelection } from '../../workspace/context.js'
import { bandRoute } from '../../workspace/groups.js'
import { bandEffect } from '../../workspace/insert_actions.js'
import { tap, listen } from '../../workspace/listening.js'
import { live } from '../../workspace/live.js'
import { openDrawing } from '../../workspace/navigation.js'
import { grid } from './actions.js'
import { revealBand } from './harmonic_range.js'

const same = (v, group) => group && v.i === group[0] && v.last === group[1]

function assign(m, band) {
  const s = editor.session
  const audition = s.monitor === m.id && s.band === 'harmonics'
  s.edit(band ? 'Set harmonic group' : 'Clear harmonic group', () =>
    s.reshape(m, (table) => {
      if (band) table.group = band
      else delete table.group
    })
  )
  if (audition && band) listen(m.id, 'tableGroup')
}

// the selection belongs to the editor. the group follows every frame
// and keeps the same output when another range takes its place.
export function groupAction(m, v) {
  const group = grid(m).group
  if (same(v, group)) return cmd('Clear group ' + harmonicRange(...group), () => assign(m))
  const name = group ? 'Replace group with ' : 'Group harmonics '
  return cmd(name + harmonicRange(v.i, v.last), () => assign(m, [v.i, v.last]))
}

export function groupButton(m, v) {
  const group = grid(m).group
  const label = !group ? '+ Group' : 'Set group'
  const control = short('Set harmonic group', label, () => assign(m, [v.i, v.last]))
  return live(control, (n) => {
    n.disabled = !!same(v, group)
    n.title = n.disabled ? 'Selection is the playback group' : groupAction(m, v).name
  })
}

function locate(m) {
  const { v } = harmonicSelection(m)
  const group = grid(m).group
  if (group) revealBand(v, group)
  if (v.mode === 'Wave') v.mode = 'Level'
  openDrawing(m)
}

export function groupLink(m) {
  const group = grid(m).group
  if (!group && !separated(m)) return
  const label = group ? 'H ' + harmonicRange(...group) : 'Group off'
  return short('Edit harmonic group', label, () => locate(m), 'key table-group-link')
}

export function groupOutput(m) {
  const group = grid(m).group
  if (!group && !separated(m)) return
  const target = group
    ? short('Select playback group', harmonicRange(...group), () => locate(m), 'flat group-range')
    : span('group-empty', 'Off')
  const clear = icon('Clear harmonic group', 'close', () => assign(m), 'plain')
  if (separated(m)) clear.title += ' · Keep output path'
  return row(
    'harmonic-output',
    target,
    group && tap(m, 'tableGroup'),
    bandRoute(m),
    group && bandEffect(m, 'harmonic group'),
    gap(),
    group && clear
  )
}
