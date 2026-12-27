import { busPanel, modulePanel } from '../modules/panel.js'

const fullEditor = (m) => (m.kind === 'main' ? busPanel() : modulePanel(m, true))
function deskSpace(parent) {
  const w = parent.clientWidth,
    h = parent.clientHeight
  return {
    cols: w < 715 ? 1 : w < 1220 ? 2 : Math.max(3, Math.floor(w / 410)),
    rows: Math.max(2, Math.floor(h / 268))
  }
}

function sizeBoard(n, cols, count) {
  n.style.setProperty('--desk-columns', Math.max(1, cols))
  n.style.maxHeight = Math.ceil(count / Math.max(1, cols)) * 390 + 'px'
}

export { fullEditor, deskSpace, sizeBoard }
