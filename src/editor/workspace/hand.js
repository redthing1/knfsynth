import { ms } from '../fabric/parameter.js'
import { canvas, plotPoint } from '../fabric/plot.js'
import { listenSettings } from '../model/choices.js'
import { handChoice } from '../model/hand.js'
import { address } from '../model/patch.js'
import { audibleItem } from './audition.js'
import { editor } from './context.js'
import { inspectCandidates } from './model_comparison.js'
import { open, openGroup } from './navigation.js'

export function keepMove(p, axes = false) {
  const s = editor.session
  const plan = handChoice(s, p, axes)
  if (!plan) return
  const { moves, title } = plan
  const { time } = moves[0].curve
  const plot = canvas(title, 'hand-trace')
  for (const [i, { curve }] of moves.entries()) {
    const trace = plot.trace(i ? 'second-move' : 'main-line')
    trace(curve.line.held.map(({ at, level }) => plotPoint(at, 0.92 - 0.84 * level)).join(''))
  }
  const cursor = plot.handle('', 'locator')
  const follow = (info) => cursor(info?.age >= 0 ? Math.min(1, info.age / time) : -1, 0)
  follow()
  const hear = () => ({ ...plan.hear(), listenMs: Math.max(800, time + 150) })
  const make = () => ({ hear, commit: plan.commit })
  const name = moves.length === 1 ? 'Keep as Contour' : 'Keep ' + title
  const item = audibleItem(name, make, (mods) => {
    if (mods.length === 1) return open(mods[0].id)
    const targets = moves.map(({ edit }) => address(edit.m, edit.key))
    openGroup(title, [...mods.map((m) => address(m, 'time')), ...targets])
  })
  if (moves.length > 1) item.help = 'One Contour per axis'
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
