import { ms } from '../fabric/parameter.js'
import { canvas, plotPoint } from '../fabric/plot.js'
import { listenSettings } from '../model/choices.js'
import { handChoice } from '../model/hand.js'
import { audibleItem } from './audition.js'
import { editor } from './context.js'
import { inspectCandidates } from './model_comparison.js'
import { open } from './navigation.js'

export function keepMove(p) {
  const s = editor.session
  const plan = handChoice(s, p)
  if (!plan) return
  const { time, line } = plan.curve
  const plot = canvas('', 'hand-trace')
  plot.trace()(line.held.map(({ at, level }) => plotPoint(at, 0.92 - 0.84 * level)).join(''))
  const cursor = plot.handle('', 'locator')
  const follow = (info) => cursor(info?.age >= 0 ? Math.min(1, info.age / time) : -1, 0)
  follow()
  const hear = () => ({ ...plan.hear(), listenMs: Math.max(800, time + 150) })
  const make = () => ({ hear, commit: plan.commit })
  const item = audibleItem('Keep as Contour', make, (m) => open(m.id))
  item.trial.draw = follow
  const inspect = inspectCandidates(
    [true],
    (moving) => (moving ? hear() : listenSettings(s, p.node, {})),
    (moving, _, info) => follow(moving && info),
    { original: () => false }
  )
  item.inspect = (button) => inspect(button, 0, item)
  item.hint = [plot, ms(time)]
  return item
}
