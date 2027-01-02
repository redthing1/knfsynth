import { row, span } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { listenLayer } from '../model/choices.js'
import { playingPad } from '../workspace/audition.js'
import { motion } from '../workspace/live.js'
import { comparisonButtons } from '../workspace/model_comparison.js'

// one gesture can travel between rows and return to the whole hit.
export function layerKeys(s) {
  const stroke = s.scope === 'B' ? s.padData.alt : s.padData.main
  const choices = []
  function key(label, text, part, omit = false) {
    const index = choices.length
    choices.push({
      key: index,
      label: label + ' · ' + stroke,
      text: [symbol('right'), text],
      style: !part ? 'key' : omit ? 'key layer-without' : 'key layer-only',
      part,
      omit
    })
    return index
  }
  const title = span('')
  const all = key('Hear the whole pad', title)

  function caption() {
    const name = playingPad(s.p, s.pad) ? s.padData.name : stroke
    if (title.textContent !== 'All · ' + name) title.textContent = 'All · ' + name
  }

  const rows = new Map()
  for (const part of s.group) {
    const only = key('Hear only ' + part.name, span('', 'Only'), part)
    const without = key('Hear without ' + part.name, span('', 'Without'), part, true)
    rows.set(part, [only, without])
  }

  const buttons = comparisonButtons(
    choices,
    (index) => {
      const { part, omit } = choices[index]
      return listenLayer(s, part, omit)
    },
    { live: true }
  )
  const group = (indices) =>
    row(
      'comparison-keys layer-keys',
      indices.map((i) => buttons[i])
    )
  caption()
  return { all: motion(group([all]), caption), forPart: (part) => group(rows.get(part)) }
}
