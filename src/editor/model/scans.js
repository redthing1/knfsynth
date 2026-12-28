import { groupPath, limits } from '../../knf/patch/catalog.js'
import { copy, uid } from './patch.js'

export const mainPath = Object.fromEntries(Object.keys(groupPath).map((key) => [key, key]))
const groupKeys = new Map(Object.entries(groupPath).map(([key, port]) => [port, key]))
export const isGroupControl = (key) => groupKeys.has(key)
export const mainKey = (key) => groupKeys.get(key) ?? key
export const pathFor = (key) => (isGroupControl(key) ? groupPath : mainPath)

export function copyPath(s, m) {
  for (const [key, target] of Object.entries(groupPath)) s.update(m, target, s.val(m, key))
}

// the two scans can listen to the same gestures without sharing depth.
// never replace an assignment the player already gave the group.
export function copyScan(s, m) {
  const { p } = s
  const targets = p.links.filter((link) => link.to === m.id)
  const hasOwnDepths = s.local || targets.some((l) => isGroupControl(l.key))
  const moves = hasOwnDepths ? [] : targets.filter((l) => Object.hasOwn(groupPath, l.key))
  const room = p.links.length + moves.length <= limits.routes
  const include = room && moves.length > 0
  return {
    assignments: include ? moves.length : 0,
    apply: () =>
      s.edit('Copy main scan', () => {
        copyPath(s, m)
        if (!include) return
        for (const link of moves) {
          const id = uid(p)
          p.links.push({ ...copy(link), id, key: groupPath[link.key] })
        }
      })
  }
}
