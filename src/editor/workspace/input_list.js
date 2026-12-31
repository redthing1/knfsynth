import { defs } from '../../knf/patch/catalog.js'
import { div } from '../fabric/elements.js'
import { Parameter } from '../fabric/parameter.js'
import { inputDepth, inputUnits } from '../model/oscillators.js'
import { compareItems } from './model_comparison.js'
import { previewControl } from './modulation_picker.js'
import { auditionList } from './module_picker.js'

export function wireAmount(mode, initial = inputDepth(mode)) {
  return new Parameter({ ...defs.wire.depth, initial, alternate: () => inputUnits(mode) })
}

// A tab shares one amount across new inputs. A cutoff has its own units.
// Keep the control on the sound in headphones while the pointer crosses the list.
export function inputList(name) {
  const controls = div('')
  const choices = auditionList(name, update, 'endpoint')
  const list = div('', controls, choices.list)
  list.fitMenu = (dialog) => choices.list.fitMenu?.(dialog)
  const depths = new Map()
  const views = new Map()
  let selected, base

  function amount(mode) {
    if (!depths.has(mode)) depths.set(mode, wireAmount(mode))
    return depths.get(mode)
  }

  function update(item) {
    const active = item.depth ?? base
    if (active === selected) return
    selected = active
    if (active && !views.has(active)) {
      active.onValue(() => choices.loop.playing?.refresh({ sustain: true }))
      views.set(active, previewControl(active))
    }
    controls.replaceChildren(...(active ? [views.get(active)] : []))
  }

  function show(items, depth) {
    base = depth
    choices.replace(compareItems(items, choices.loop))
  }
  return { list, show, amount, refresh: choices.refresh }
}
