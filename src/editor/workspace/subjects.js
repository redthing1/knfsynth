import { get } from './context.js'

// the same part or module can have names in the path, a panel and the map.
export const names =
  '.node-title, .part-name, .zone-name, .rack-bar .fold, :is(span,button)[data-part], .pad-select, .mix-name'

const subjects = [
  'module',
  'jump',
  'lane',
  'join',
  'feed',
  'source',
  'part',
  'chain',
  'zone',
  'pad',
  'mix'
]
const selector = subjects.map((key) => '[data-' + key + ']').join(',')

export function subjectAt(target) {
  const owner = target.closest(selector)
  if (!owner) return {}
  const key = subjects.find((k) => Object.hasOwn(owner.dataset, k))
  return { owner, node: get(owner.dataset[key]), stroke: owner.dataset.stroke }
}
