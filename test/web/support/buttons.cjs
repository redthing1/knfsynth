'use strict'

// exercise the same button handlers as the browser, without mounting the workspace.
const element = () => ({
  style: { setProperty() {} },
  closest() {
    return null
  },
  append() {},
  setAttribute() {},
  addEventListener() {},
  setPointerCapture() {}
})

function buttonDocument(querySelector = () => null) {
  return { createElement: element, createElementNS: element, querySelector }
}

module.exports = { buttonDocument }
