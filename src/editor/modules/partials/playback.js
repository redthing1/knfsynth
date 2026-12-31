import { math } from '../../../host/wasm/module.js'
import { fields } from '../../../knf/patch/catalog.js'
import { plotAxis } from '../../fabric/adjustment.js'
import { clamp } from '../../model/patch.js'
import { val, part, signal, soundingPitch, param } from '../../workspace/context.js'
import { drag } from '../../workspace/controls.js'
import { liveSize } from '../../workspace/live.js'
import { showParam } from '../../workspace/readout.js'

export function measure(m, info, cursor) {
  const model = { partials: val(m, 'partials') }
  for (const k of fields.bank) model[k] = signal(m, k, info?.controls)
  const pitch = soundingPitch(part(m.id), info)
  const time = model.stagger && model.partials.points.length > 1 ? cursor : undefined
  return {
    ...math.partials(model, pitch, time),
    life: model.life,
    air: model.air,
    airWidth: model.airWidth
  }
}

const row = (i, n) => 1 - (i + 0.5) / n

// draw one segment per contiguous run. unselected harmonics keep
// reading at the master playhead, even between two moving groups.
function path(times, weights) {
  const x = (i) => (360 * times[i]).toFixed(2)
  const y = (i) => (100 * row(i, times.length)).toFixed(2)
  let line = ''
  for (let first = 0; first < times.length; first++) {
    if (!weights[first]) continue
    let last = first
    while (weights[last + 1]) last++
    line += 'M' + x(first) + ' ' + y(first)
    line += last === first ? 'm0 -1v2' : 'L' + x(last) + ' ' + y(last)
    first = last
  }
  return line
}

export function groupCursor(map, m) {
  const trace = map.trace('group-cursor')
  return (info) => {
    const t = info?.cursor?.[m.id] ?? (val(m, 'clock') === 3 ? val(m, 'seek') / 100 : null)
    if (t == null || !signal(m, 'stagger', info?.controls)) return trace('')
    const { times, weights } = measure(m, info, t)
    trace(times ? path(times, weights) : '')
  }
}

// anchor the handles halfway through the scan. a moving playhead can
// pass underneath the pointer without changing the scale of the drag.
export function staggerHandles(map, m) {
  const guide = map.trace('group-cursor guide')
  const control = param(m, 'stagger')
  function grip(edge) {
    const pin = map.handle('Stagger', 'stagger-grip')
    pin.element.title = 'Drag to stagger the group'
    pin.element.fieldAt = () => control
    drag(
      pin.element,
      'Stagger',
      (q) => {
        const partials = val(m, 'partials')
        const { times } = math.partials({ partials, stagger: control.max }, 60, 0.5)
        const reach = times[edge(partials.group)] - 0.5
        const travel = 2 * Math.abs(reach) * map.clientWidth
        return { direction: Math.sign(reach), move: plotAxis(control, q.w, travel) }
      },
      (q, { direction, move }) => {
        move(direction * q.dx, q.travel('x').fine)
        showParam(control)
      }
    )
    pin.element.ondblclick = () => control.set(0)
    return pin
  }

  const first = (group) => group.indexOf(1)
  const last = (group) => group.lastIndexOf(1)
  const low = grip(first)
  const high = grip(last)
  map.fieldAt = ({ x, y }) => {
    const pin = document.elementFromPoint(x, y)
    if (pin === low.element || pin === high.element) return control
  }
  liveSize(
    guide.element,
    ({ height }) => {
      const partials = val(m, 'partials')
      const { group } = partials
      const a = first(group)
      const b = last(group)
      const { times } = math.partials({ partials, stagger: control.value }, 60, 0.5)
      guide(path(times, group))
      const y = (i) => clamp(row(i, group.length), 5 / height, 1 - 5 / height)
      low((y(a) - y(b)) * height >= 16 ? times[a] : -1, y(a))
      high(b >= 0 ? times[b] : -1, y(b))
    },
    map
  )
}
