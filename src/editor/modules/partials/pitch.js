import { bank } from '../../model/bank.js'
import { pitchRuler } from '../pitch.js'
import { measure } from './playback.js'
import { frame, height, index, listenPartials, values } from './state.js'

export function pitchPlot(m) {
  const plot = pitchRuler(m, {
    label: 'Tune partial',
    range: values.Tune.max,
    key: 'offsets',
    index: () => index(m),
    measure(i) {
      const region = measure(m)
      return {
        assigned: !region.radius && !!region.weights[i],
        prefix: region.radius && region.transpose !== 1 ? 'Input · ' : '',
        tones: frame(m).levels.map((level, j) => ({
          frequency: bank.frequency(region, j),
          height: height(level)
        }))
      }
    }
  })
  listenPartials(plot, m)
  return plot
}
