'use strict'
const { library } = require('./web/setup.cjs')
const { replace, addMod, publish, route } = require('../src/editor/model/compose.js')
const { media } = require('../src/editor/model/material.js')
const { copy, lookup } = require('../src/editor/model/patch.js')
const { Session } = require('../src/editor/model/session.js')

function editedKit() {
  const first = library.get('hold').open().patch
  const other = copy(first)
  const source = first.parts[1].sources[0]
  const alternate = (first.local[first.pads[0].id + 'B'] ??= {})
  alternate[source.id + '.asset'] = { id: 'deepTap' }
  alternate[first.parts[0].amp.id + '.duration'] = 75
  replace(first, source, 'osc')
  other.parts[0].amp.duration = 162.5
  other.main.level = -9
  const session = new Session(first, () => {}, other)
  const saved = media.comparison(session, { layout: 'Desk' })

  for (const side of saved.sides) {
    const macro = addMod(side, 'macro', 'Touch')
    publish(side, lookup(side, side.automation[0]), 0)
    publish(side, macro, 1)
    route(side, macro, side.parts[0].amp, 'level', -4)
  }

  return saved
}

module.exports = { editedKit }
