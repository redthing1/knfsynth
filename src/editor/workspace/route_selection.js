import { $ } from '../fabric/elements.js'
import { groupRoute, routeGroups } from '../model/route_groups.js'
import { paths } from '../model/patch.js'
import { editor } from './context.js'
import { into } from './scroll.js'

export function markRoute(list, id) {
  const selected = $('.selected', list)
  if (selected?.dataset.route === id) return selected
  selected?.classList.remove('selected')
  const row = $('[data-route="' + id + '"]', list)
  row?.classList.add('selected')
  return row
}

export function locateRoute(list, id) {
  if (!list || !id) return
  const row = markRoute(list, id)
  if (row) into(row, list)
  return row
}

// A narrower grid can move a visible target several rows. Only follow it
// while the player hasn't scrolled off that row to inspect other targets.
export function restoreRouteList(list, view) {
  list.scrollTop = view.linkScroll || 0
  locateRoute(list, view.route)

  let width = list.clientWidth
  let away
  list.onscroll = () => {
    view.linkScroll = list.scrollTop
    if (width !== list.clientWidth) return
    const selected = $('.selected', list)
    if (!selected) return
    const row = selected.getBoundingClientRect()
    const region = list.getBoundingClientRect()
    away = row.bottom <= region.top || row.top >= region.bottom ? selected : null
  }
  const resize = new ResizeObserver(() => {
    if (!list.isConnected) return resize.disconnect()
    width = list.clientWidth
    const selected = $('.selected', list)
    if (selected && selected !== away) into(selected, list)
  })
  resize.observe(list)
}

// A deliberate part or pad choice can move the cursor. Rebuilding the
// panel or visiting an exact destination must keep the selected cable.
export function nearbyRoute(from, part, pad) {
  const s = editor.session
  const groups = routeGroups(s, paths(s.p, from))
  const nearby = groups.filter((g) => (pad ? g.pad?.id === pad : g.part === part))
  const current = s.byId.get(editor.view.route)
  if (nearby.some((g) => g.links.includes(current))) return current
  const preferred = nearby.find((g) => g.part === part) ?? nearby[0]
  if (preferred) return groupRoute(s, preferred, current)
}
