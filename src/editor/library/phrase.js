import { math } from '../../host/wasm/module.js'
import { defs } from '../../knf/patch/catalog.js'
import { accents } from '../model/meter.js'
import { div, span } from '../fabric/elements.js'
import { midi } from '../fabric/parameter.js'
import { svg } from '../fabric/plot.js'
import { path as describePath } from './ingredients.js'

// draw from the same swung onsets the player uses. the workspace moves
// the highlight with the rest of the pattern's step indicators.
function score(seq, hits, pitched) {
  const height = pitched ? 88 : 18
  const step = math.stepTime(seq.bpm)
  const graph = svg('svg', {
    viewBox: '0 0 ' + seq.steps * 12 + ' ' + height,
    preserveAspectRatio: 'none',
    class: 'try-score',
    'aria-hidden': true
  })
  for (const [i, mark] of accents(seq).entries()) {
    graph.append(
      svg('rect', {
        x: i * 12,
        y: 0,
        width: 12,
        height,
        'data-step': i,
        class: mark || 'sub'
      })
    )
  }

  const keys = hits.map((e) => e.key)
  const low = Math.min(...keys),
    high = Math.max(...keys)
  for (const hit of hits) {
    const x = (12 * math.clockTime(seq, hit)) / step
    const level = hit.v / 127
    const h = pitched ? 4 : 3 + Math.round(level * 12)
    const y = pitched
      ? height / 2 -
        h / 2 +
        (((low + high) / 2 - hit.key) * (height - 16)) / Math.max(12, high - low)
      : height - h - 1
    const bar = svg('rect', {
      x,
      y,
      width: pitched ? Math.max(2, hit.hold * 12 - 1) : 8,
      height: h,
      opacity: 0.42 + 0.58 * level,
      class: hit.alt ? 'alternate' : 'normal'
    })
    graph.append(bar)
  }
  if (!pitched) return graph
  return div(
    'try-roll',
    div('try-scale', span('', midi(high)), high !== low && span('', midi(low))),
    graph
  )
}

function layers(patch, visit) {
  const play = patch.seq.events.length ? score(patch.seq, patch.seq.events, true) : null
  const parts = patch.parts.map((b) => {
    const rule = patch.mods.find((m) => m.id === b.rule)
    const range = b.keyLow > defs.part.keyLow.min || b.keyHigh < defs.part.keyHigh.max
    const detail = [
      rule?.name,
      b.keyRole && defs.part.keyRole.options[b.keyRole],
      range && midi(b.keyLow) + '–' + midi(b.keyHigh)
    ].filter(Boolean)
    const path = describePath(patch, b)
    const line = div(
      'try-layer',
      span('library-name', b.name),
      span('try-path', path),
      span('library-detail', detail.join(' · '))
    )
    line.title = [b.name, path, ...detail].join(' · ')
    return visit ? visit(b, line) : line
  })
  return play ? [play, ...parts] : parts
}

function strikes(seq, source) {
  const hits = seq.events.filter((e) =>
    source.kind === 'pad' ? e.pad === source.id : e.holds[source.id] != null
  )
  return score(seq, hits, false)
}

export const phrase = { layers, strikes }
