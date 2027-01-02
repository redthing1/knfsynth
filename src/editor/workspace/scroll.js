import { $, $$, row, icon } from '../fabric/elements.js'

// editors can be rebuilt while working on a path beyond the first page.
export function rememberPaths() {
  const positions = $$('#editors [data-paths]').map((n) => [n.dataset.paths, n.scrollTop])
  return () => {
    for (const [id, offset] of positions) {
      const list = $('#editors [data-paths="' + id + '"]')
      if (list) list.scrollTop = offset
    }
  }
}

function sendFocus() {
  const active = document.activeElement
  if (!active?.matches('.send-link:focus-visible, .feed-from:focus-visible')) return
  const id = active.closest('[data-feed]').dataset.feed
  const feed = '[data-feed="' + id + '"]'
  return active.matches('.send-link') ? '.send-link' + feed : '.feed-strip' + feed + ' .feed-from'
}

// Keep offsets and ids only. A visit can replace the Desk and sidebar twice.
export function rememberViewport() {
  const focus = sendFocus()
  const restorePaths = rememberPaths()
  const top = $('#editors').scrollTop
  const owner = $('.signal-path')?.dataset.owner
  const path = $('.path-scroll')?.scrollTop
  return () => {
    $('#editors').scrollTop = top
    if (path != null && $('.signal-path')?.dataset.owner === owner)
      $('.path-scroll').scrollTop = path
    restorePaths()
    if (focus) $(focus)?.focus({ preventScroll: true })
  }
}

// Restore both axes when a panel is rebuilt. A new pin starts at the end.
export function rememberScroll(region, state, key) {
  const position = state[key]
  if (position === Infinity) region.scrollTo(region.scrollWidth, region.scrollHeight)
  else if (position) region.scrollTo(position)
  region.onscroll = () => {
    state[key] = { left: region.scrollLeft, top: region.scrollTop }
  }
}

function into(n, region, margin = 0) {
  if (!n || !region) return
  const a = n.getBoundingClientRect(),
    b = region.getBoundingClientRect()
  if (a.top < b.top || a.height > b.height) region.scrollTop += a.top - b.top - 2
  else if (a.bottom > b.bottom) region.scrollTop += a.bottom - b.bottom + 2
  const pad = Math.max(0, Math.min(margin, (b.width - a.width) / 2 - 2))
  if (a.left < b.left + pad || a.width > b.width) region.scrollLeft += a.left - b.left - 2 - pad
  else if (a.right > b.right - pad) region.scrollLeft += a.right - b.right + 2 + pad
}

// measure the whole row against the space available without either button.
// including the buttons in that comparison would keep them visible after a resize.
export function browseChain(content) {
  const strip = row('desk-chain', content)
  const step = (direction) => () => {
    strip.scrollLeft += direction * strip.clientWidth * 0.75
  }
  const back = icon('Scroll left', 'prev', step(-1), 'plain')
  const next = icon('Scroll right', 'next', step(1), 'plain')
  const bar = row('desk-nav', back, strip, next)
  back.hidden = next.hidden = true

  function update() {
    back.disabled = strip.scrollLeft <= 0.5
    next.disabled = strip.scrollWidth - strip.clientWidth - strip.scrollLeft <= 0.5
  }
  strip.addEventListener('scroll', update, { passive: true })
  const size = new ResizeObserver(() => {
    if (!bar.isConnected) return size.disconnect()
    back.hidden = next.hidden = content.offsetWidth <= bar.clientWidth
    into($('[data-follow]', strip), strip, 88)
    update()
  })
  size.observe(bar)
  size.observe(content)
  return bar
}

// a compact host can show less than one editor. when jumping into a
// mixer preserve its active row, even if the title scrolls out of view.
function showEditor(node, region) {
  if (!node || !region) return
  // a nested split starts on its parent lane, above its own returns.
  const panel = node.closest('[data-paths]') || node
  const active = panel.querySelector('.return-strip.current,.feed-strip.current')
  const tree = (active || node).closest('[data-paths]')
  if (tree) {
    into(active || node, tree)
    node = tree.closest('.module')
  }
  const row = node.offsetHeight > region.clientHeight && active
  if (!row && node.closest('.board') && node.offsetHeight * 2 > region.clientHeight) {
    const card = node.getBoundingClientRect()
    const view = region.getBoundingClientRect()
    if (card.top < view.top || card.bottom > view.bottom) region.scrollTop += card.top - view.top
    return
  }
  into(row || node, region)
  const header = node.parentNode?.firstElementChild
  if (
    (header?.classList.contains('combined-response') || header?.classList.contains('axis')) &&
    getComputedStyle(node).position !== 'sticky' &&
    getComputedStyle(header).position === 'sticky'
  ) {
    const clipped = header.getBoundingClientRect().bottom - node.getBoundingClientRect().top
    if (clipped > 0) region.scrollTop -= clipped
  }
}

function editorRegion(node) {
  const row = node?.closest('.zone-desk')
  return row && getComputedStyle(row).overflowY === 'auto' ? row : $('#editors')
}

export { into, editorRegion, showEditor }
