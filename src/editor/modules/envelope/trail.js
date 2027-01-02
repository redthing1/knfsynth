export const sameShape = (x, y) =>
  x === y ||
  (x.wait === y.wait &&
    x.a === y.a &&
    x.d === y.d &&
    x.s === y.s &&
    x.r === y.r &&
    x.attackBend === y.attackBend &&
    x.ease === y.ease &&
    x.curve === y.curve &&
    x.releaseBend === y.releaseBend)

// keep the continuation behind the editable line so shared segments stay quiet.
export function envelopeTrail(plot, base, outline, mark) {
  const guide = plot.trace('envelope-guide')
  const played = plot.trace('played-envelope')
  plot.svg.insertBefore(guide.element, base.element)

  let previous, from
  return (point) => {
    if (point == null || point === -1) {
      if (previous) {
        guide('')
        played('')
        previous = undefined
      }
      return mark(-1)
    }

    const { x, shape, gate } = point
    if (!previous || !sameShape(previous, shape) || gate !== from) {
      const path = outline(shape, gate)
      guide(path !== base.element.getAttribute('d') ? path : '')
      played(path)
      previous = shape
      from = gate
    }

    played.element.style.clipPath = x >= 1 ? '' : 'inset(0 ' + 100 * (1 - x) + '% 0 0)'
    mark(x, point)
  }
}
