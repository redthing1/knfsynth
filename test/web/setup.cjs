'use strict'
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')

// load the same headless scripts, in the same order, as the offline page.
const web = resolve(__dirname, '../../web')
const page = readFileSync(resolve(web, 'index.html'), 'utf8')
for (const [, src] of page.matchAll(/<script (?:data-browser )?data-runtime src="([^"]+)"/g))
  require(resolve(web, src))

module.exports = global.KNF.Instruments
module.exports.engine = (rate, announce) => {
  const M = module.exports
  const player = M.runtime(M.wasmModule(), rate, M.nodeIds, announce)
  return { ...player, message: M.encodeTo(player.message) }
}
module.exports.renderNote = require('./support/render.cjs')
