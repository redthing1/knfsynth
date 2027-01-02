import { row, span } from '../fabric/elements.js'
import { symbol } from '../fabric/symbols.js'
import { hasLevel } from '../model/assignment.js'
import { listenConnection } from '../model/choices.js'
import { compactName, editor, val } from '../workspace/context.js'
import { number } from '../workspace/controls.js'
import { linkMode } from '../workspace/driver.js'
import { live } from '../workspace/live.js'
import { comparisonKeys } from '../workspace/model_comparison.js'

export function linkAmount(plug, key) {
  const mode = span('link-mode')
  const amount = row(
    'link-amount',
    mode,
    number(plug, key, { arrows: false }),
    span('connector', '→')
  )
  return live(amount, () => {
    const { short, name } = linkMode(plug)
    if (mode.textContent !== short) {
      mode.textContent = short
      mode.title = name
    }
    amount.classList.toggle('bypassed', !val(plug, 'on'))
  })
}

export function linkComparison(plug, { source, target }) {
  const s = editor.session
  const strip = comparisonKeys(
    [
      { key: 'all', text: 'All', label: 'Hear the full mix' },
      {
        key: 'source',
        text: [symbol('headphones'), span('short-name', compactName(source))],
        label: 'Hear ' + source.name + ' before Direct'
      },
      {
        key: 'link',
        text: '−' + linkMode(plug).short,
        label: 'Hear without ' + source.name + ' driving ' + target.name
      },
      { key: 'direct', text: '−Direct', label: 'Hear without ' + source.name + ' in the mix' }
    ],
    (key) => listenConnection(s, source, plug, key),
    { live: true }
  )
  const button = (key) => strip.querySelector('[data-model-choice="' + key + '"]')
  const sourceButton = button('source')
  const link = button('link')
  const direct = button('direct')
  const mix = row('link-direct', span('', 'Direct'), number(source, 'level', { arrows: false }))
  mix.title = source.name + ' · Level in the mix'
  const tools = row('link-comparison', mix, strip)
  const pad = s.padFor(source)
  // Either stroke can play while editing the shared sound.
  const shared = pad && !s.scopeFor(source)
  const enabled = (m) =>
    shared ? s.val(m, 'on', pad.id + 'A') || s.val(m, 'on', pad.id + 'B') : val(m, 'on')
  return live(tools, () => {
    const name = '−' + linkMode(plug).short
    if (link.textContent !== name) link.textContent = name
    const on = enabled(source)
    sourceButton.disabled = !on
    link.disabled = !on || !enabled(plug) || !enabled(target)
    const audible = shared || hasLevel(s, source) || s.p.automation?.includes(source.id + '.level')
    direct.disabled = !on || !audible
  })
}
