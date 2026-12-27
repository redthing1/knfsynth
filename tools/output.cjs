'use strict'
const fs = require('node:fs')
const path = require('node:path')

// Leave timestamps alone when another part of the package changed.
module.exports = function output(name, data) {
  const file = path.resolve(__dirname, '..', name)
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === data) return
  if (process.argv.includes('--check')) throw Error('Packaged file is out of date — ' + name)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, data)
}
