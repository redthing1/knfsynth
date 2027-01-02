import { $$ } from '../fabric/elements.js'
import { get } from './context.js'

// the same part or module can have names in the path, a panel and the map.
export const names =
  '.node-title, .part-name, .zone-name, :is(span,button)[data-part], .pad-select, .mix-name'

const subjects = ['module', 'jump', 'lane', 'join', 'feed', 'source', 'part', 'zone', 'pad', 'mix']
const selector = subjects.map((key) => '[data-' + key + ']').join(',')

export function subjectAt(target) {
  const owner = target.closest(selector)
  if (!owner) return {}
  const key = subjects.find((k) => Object.hasOwn(owner.dataset, k))
  return { owner, node: get(owner.dataset[key]), stroke: owner.dataset.stroke }
}

export const pathNames = '.path-module, .path-lane, button.path-join, .output-link, .send-link'

// Keyboard navigation and listening walk the same visible rows.
export function pathStep(label, delta, horizontal = false) {
  const strip = label.closest('.path-scroll')
  if (!strip) return
  const row = label.closest('.path-step, .inline-send')
  const steps = $$(pathNames, strip).filter((key) => key.offsetWidth)
  const index = label.matches(pathNames)
    ? steps.indexOf(label)
    : steps.findIndex((key) => row?.contains(key))

  // Vertical steps keep one stop per send. Horizontal steps compare its two ends.
  if (horizontal && row?.matches('.inline-send')) {
    const origin = row.querySelector('.send-origin')
    if (origin && label !== origin && delta < 0) return { strip, target: origin }
    if (origin && label === origin && delta > 0) return { strip, target: steps[index] }
  }
  if (index >= 0) return { strip, target: steps[index + delta] }
}
