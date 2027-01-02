import { fields } from '../../../knf/patch/catalog.js'
import { editor, part, soundingPitch } from '../../workspace/context.js'
import { activePlot, live, plotChanges } from '../../workspace/live.js'

// keep the editable handles on the original settings while the curve
// follows the pickup in the headphones. the spectrum has its own probe.
export function pickupPlot(plot, m, handles, points, draw, labelWidth) {
  const owner = part(m.id)
  const taps = points.map((p) => p.outlet)
  const hearing = () => (editor.session.monitor === m.id ? editor.session.band : '')
  const selected = (band) => points[taps.indexOf(band)]
  handles.listen(m, taps, () => selected(hearing()) ?? points[0])

  // drive changes the transients, not the small-signal response.
  const keys = fields[m.kind].filter((key) => key !== 'loopDrive')
  const paint = plotChanges(m, keys, (values, rate, { key, band }) => {
    const model = band ? { ...values, mix: band === 'input' ? 0 : 100 } : values
    const heard = selected(band)
    for (const p of points) p.handle.element.classList.toggle('selected', p === heard)
    draw(model, rate, key, heard, comparison)
  })

  let playing, view, comparison, heldPitch
  function update(info) {
    const key = heldPitch ?? soundingPitch(owner, info)
    const band = comparison || editor.view.spectrum === m.id ? '' : hearing()
    if (!view || view.key !== key || view.band !== band) view = { key, band }
    paint(info, view)
  }
  live(plot, () => {
    handles.position(labelWidth)
    update(playing)
  })
  activePlot(plot, m, (info) => {
    playing = info
    update(info)
  })
  function compare(choice) {
    if (comparison === choice) return
    comparison = choice
    view = null
    update(playing)
  }

  // A played resonance can move an octave when a key is released.
  // Keep the gesture in the register where the player picked it up.
  function holdPitch(held) {
    if (held) heldPitch = view?.key
    else if (heldPitch != null) {
      heldPitch = undefined
      update(playing)
    }
  }
  return { compare, holdPitch }
}
