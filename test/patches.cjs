'use strict'
const M = require('./web/setup.cjs')

function editedKit() {
  const first = M.library.get('hold').open().patch
  const other = M.copy(first)
  const source = first.parts[1].sources[0]
  first.local[first.pads[0].id + 'B'] ??= {}
  first.local[first.pads[0].id + 'B'][source.id + '.asset'] = { id: 'deepTap' }
  M.replace(first, source, 'osc')
  other.main.level = -9
  const session = new M.Session(first, () => {}, other)
  const saved = M.media.comparison(session, { layout: 'Desk' })

  for (const side of saved.sides) {
    const macro = M.addMod(side, 'macro', 'Touch')
    M.publish(side, macro, 1)
    M.route(side, macro, side.parts[0].amp, 'level', -4)
  }

  return saved
}

module.exports = { editedKit }
