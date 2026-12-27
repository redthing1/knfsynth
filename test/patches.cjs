'use strict'
const { library } = require('./web/setup.cjs')
const { replace, addMod, publish, route } = require('../src/editor/model/compose.js')
const { media } = require('../src/editor/model/material.js')
const { copy } = require('../src/editor/model/patch.js')
const { Session } = require('../src/editor/model/session.js')

function editedKit() {
  const first = library.get('hold').open().patch
  const other = copy(first)
  const source = first.parts[1].sources[0]
  first.local[first.pads[0].id + 'B'] ??= {}
  first.local[first.pads[0].id + 'B'][source.id + '.asset'] = { id: 'deepTap' }
  replace(first, source, 'osc')
  other.main.level = -9
  const session = new Session(first, () => {}, other)
  const saved = media.comparison(session, { layout: 'Desk' })

  for (const side of saved.sides) {
    const macro = addMod(side, 'macro', 'Touch')
    publish(side, macro, 1)
    route(side, macro, side.parts[0].amp, 'level', -4)
  }

  return saved
}

module.exports = { editedKit }
