import { limits } from '../../../knf/patch/catalog.js'
import { number } from '../../fabric/controls.js'
import { Parameter } from '../../fabric/parameter.js'
import { modeSelection } from '../../workspace/context.js'
import { listenAcross } from '../../workspace/listen_path.js'
import { followSelection } from '../../workspace/listening.js'
import { live, refresh } from '../../workspace/live.js'

// the mode editor and the contact view follow the same ring through a solo.
export function modePicker(m, plot) {
  const view = modeSelection(m)
  function choose(i) {
    if (i === view.i) return
    view.i = i
    followSelection(m, plot.dataset.band)
    refresh()
  }
  const at = (x) => Math.min(limits.modes - 1, Math.floor(limits.modes * x))
  const picker = {
    current: () => view.i,
    select: choose,
    order: () => Array(limits.modes).keys()
  }
  listenAcross(plot, m, 'mode', { ...picker, at })
  const listen = (target) => listenAcross(target, m, 'mode', { ...picker, at: picker.current })

  const selected = new Parameter({
    name: 'Resonance number',
    min: 1,
    max: limits.modes,
    step: 1,
    initial: view.i + 1,
    change: (p) => choose(p.value - 1)
  })
  const index = live(number(selected, { format: (n) => '#' + n }), () => {
    if (!selected.editing) selected.set(view.i + 1, true)
  })
  index.classList.add('mode-number')
  return { view, at, choose, index, listen }
}
