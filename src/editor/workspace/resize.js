// Keep control sizes independent of the host surfaces. More room can reveal
// extra editors, but resizing never reloads a patch or touches audio state.
;(function (M, U) {
  'use strict'
  const { $ } = U
  function separator(rail) {
    const area = rail ? '#map' : '#lower',
      prop = rail ? '--parts-size' : '--lower-size'
    const handle = U.mark(
      U.div('resize-edge ' + (rail ? 'resize-rail' : 'resize-dock')),
      (rail ? 'Parts width' : 'Lower panel height') + ' · drag to resize, double-click to reset'
    )
    handle.setAttribute('role', 'separator')
    handle.setAttribute('aria-controls', area.slice(1))
    handle.setAttribute('aria-orientation', rail ? 'vertical' : 'horizontal')
    handle.tabIndex = 0
    const host = $('#instrument')
    const size = () => (rail ? $(area).offsetWidth : $(area).offsetHeight)
    const range = () =>
      rail
        ? [184, Math.min(415, Math.floor(innerWidth * 0.32))]
        : [
            140,
            Math.max(
              140,
              Math.floor(
                Math.min(
                  innerHeight * (innerWidth <= 640 ? 0.54 : 0.58),
                  innerHeight - (innerWidth <= 640 ? 424 : 340)
                )
              )
            )
          ]
    function read() {
      const [lo, hi] = range()
      handle.setAttribute('aria-valuemin', lo)
      handle.setAttribute('aria-valuemax', hi)
      handle.setAttribute('aria-valuenow', size())
      handle.setAttribute('aria-valuetext', size() + ' px')
    }
    function set(x) {
      if (x == null) host.style.removeProperty(prop)
      else host.style.setProperty(prop, Math.round(M.clamp(x, ...range())) + 'px')
      read()
    }
    handle.onpointerdown = (e) => {
      if (e.button !== 0 || handle.hasAttribute('data-active')) return
      e.preventDefault()
      const p = e.pointerId,
        before = host.style.getPropertyValue(prop),
        base = size()
      const start = rail ? e.clientX : -e.clientY
      let moved = false
      handle.setPointerCapture(p)
      handle.dataset.active = ''
      function finish(cancel) {
        handle.onpointermove =
          handle.onpointerup =
          handle.onpointercancel =
          handle.onlostpointercapture =
            null
        window.removeEventListener('keydown', key)
        window.removeEventListener('blur', blur)
        if (handle.hasPointerCapture(p)) handle.releasePointerCapture(p)
        delete handle.dataset.active
        if (cancel && moved) {
          host.style.setProperty(prop, before)
          read()
        }
      }
      function key(e) {
        if (e.key === 'Escape') {
          e.preventDefault()
          finish(true)
        }
      }
      const blur = () => finish(true)
      window.addEventListener('keydown', key)
      window.addEventListener('blur', blur)
      handle.onpointermove = (ev) => {
        if (ev.pointerId !== p) return
        const delta = (rail ? ev.clientX : -ev.clientY) - start
        if (Math.abs(delta) > 1) moved = true
        if (moved) set(base + delta)
      }
      handle.onpointerup = (ev) => {
        if (ev.pointerId === p) finish(false)
      }
      handle.onlostpointercapture = handle.onpointercancel = blur
    }
    handle.ondblclick = () => set(null)
    handle.onfocus = read
    handle.onkeydown = (e) => {
      const d = rail ? { ArrowLeft: -1, ArrowRight: 1 } : { ArrowUp: 1, ArrowDown: -1 }
      if (e.key in d) set(size() + d[e.key] * (e.shiftKey ? 1 : 8))
      else if (e.key === 'Home' || e.key === 'Enter') set(null)
      else return
      e.preventDefault()
    }
    return handle
  }
  function resizeSurface() {
    $('#dock').prepend(separator(false))
    const editors = $('#editors')
    // A saved scrollTop can put a focused module many screens away after
    // a row wraps. Remember whether the player could actually see it. A
    // deliberate scroll away from the selection cancels this preference.
    let anchor, width, height
    function track() {
      width = editors.clientWidth
      height = editors.clientHeight
      const node = $('[data-module].current', editors)
      anchor = null
      if (!node) return
      const area = U.editorRegion(node)
      const b = area.getBoundingClientRect(),
        r = node.getBoundingClientRect()
      const shown = Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top)
      if (shown > 0 && shown >= Math.min(b.height, r.height) * 0.5) anchor = node
    }
    editors.addEventListener(
      'scroll',
      (e) => {
        if (e.target !== editors && !e.target.matches('.focus-row')) return
        // Some hosts clamp scroll positions before the ResizeObserver fires.
        if (width === editors.clientWidth && height === editors.clientHeight) track()
      },
      { capture: true, passive: true }
    )
    U.trackSurface = track
    const observe = new ResizeObserver(() => {
      const board = $('.board', editors)
      const saved = anchor
      if (board?.fit) board.fit()
      if (saved?.isConnected) {
        const node = saved,
          area = U.editorRegion(node),
          active = document.activeElement
        U.into(node.offsetHeight > area.clientHeight && node.contains(active) ? active : node, area)
      }
      if (board) {
        U.selected()
        U.refresh()
      } else track()
    })
    observe.observe(editors)
  }
  U.resizeSurface = resizeSurface
  U.resizeRail = () => separator(true)
  U.resetLower = () => $('#instrument').style.removeProperty('--lower-size')
})(KNF.Instruments, KNF.Instruments.UI)
