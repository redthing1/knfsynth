import { menu } from '../../fabric/controls.js'
import { $, div, gap, head, icon, panel, pressed, row, short, span } from '../../fabric/elements.js'
import { symbol } from '../../fabric/symbols.js'
import { newPad, padActions } from '../../panels/performance.js'
import { padTarget, strike } from '../../panels/play.js'
import { ruleButton } from '../../panels/repeat.js'
import { partActions, partMenu } from '../actions.js'
import { rename } from '../commands.js'
import { editor, get, val } from '../context.js'
import { number, power } from '../controls.js'
import { solo } from '../listening.js'
import { live, motion } from '../live.js'
import { openField, openPart, selectPad } from '../navigation.js'
import { resizeRail } from '../resize.js'
import { into } from '../scroll.js'
import { pathView, rememberPath } from './map.js'

function partRow(b) {
  const name = short('Edit ' + b.name, b.name, () => openPart(b), 'flat part-name')
  name.addEventListener('dblclick', () => rename(b))
  motion(name, (info) => {
    const active = !!info.timing?.[b.id] && editor.session.inSolo(b)
    name.classList.toggle('playing', active)
  })
  const stack = short(
    'Edit ' + b.name + ' voice stack',
    '',
    () => openField(b.amp.id, 'stackDetune', false),
    'flat part-count'
  )
  live(stack, () => {
    const count = val(b, 'stack')
    stack.hidden = count === 1
    stack.textContent = '×' + count
  })
  const heading = row(
    'part-top',
    power(b),
    name,
    stack,
    b.rule && ruleButton(b),
    number(b.amp, 'level'),
    solo(b),
    menu(b.name + ' options', () => partActions(b), '', 'plain')
  )
  const item = panel('map-entry', heading)
  item.dataset.part = b.id
  item.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.target.closest('button,input,.setting,[data-control]'))
      return
    openPart(b)
  })
  return live(item, (n) => n.classList.toggle('muted', !val(b, 'on') || !editor.session.inSolo(b)))
}

function partList(parts) {
  const list = div('map-parts', parts.map(partRow))
  if (parts.length < 2) return list

  // the path can grow without a window resize. keep a visible selection
  // in reach, but respect a deliberate scroll to a different part.
  let height = 0
  const resize = new ResizeObserver(() => {
    if (!list.isConnected) return resize.disconnect()
    const previous = height
    height = list.clientHeight
    if (!height || (previous && height >= previous)) return

    const current = $('.current', list)
    if (!current) return
    const top = current.getBoundingClientRect().top - list.getBoundingClientRect().top
    if (!previous || (top >= 0 && top < previous)) into(current, list)
  })
  resize.observe(list)
  return list
}

function padList(main) {
  const { session, view } = editor
  const pad = session.padData
  const list = div('pads')
  const name = padTarget(span('pad-name', pad.name), pad)
  const toggle = short(
    'Choose pad · ' + pad.name,
    [name, symbol('down')],
    () => {
      view.padsOpen = list.hidden
      fit()
    },
    'flat choose-pad'
  )
  const title = head(
    'group-label',
    toggle,
    gap(),
    solo(pad),
    menu('Pad settings', () => padActions(pad), '', 'plain'),
    menu('Add a drum pad', newPad, '+ Pad')
  )
  const bank = panel('pad-bank inset', title, list)

  // A short window can show the sound and still leave the whole kit one tap away.
  const compact = () => editor.dockMode === 'single' || main.clientHeight < 368
  function fit() {
    const show = view.padsOpen ?? !compact()
    if (toggle.getAttribute('aria-expanded') === String(show)) return
    list.hidden = !show
    toggle.setAttribute('aria-expanded', show)
    if (show) into($('.pad[data-pad="' + session.pad + '"]', list), list)
  }
  bank.fit = fit
  for (const d of session.p.pads) {
    const choose = () => {
      if (compact()) view.padsOpen = false
      selectPad(d.id, '')
      fit()
    }
    const b = short('Edit ' + d.name, d.name, choose, 'pad-select')
    pressed(b, session.pad === d.id)
    const tap = icon('Strike ' + d.name, 'right', (e) => strike(d, e.shiftKey), 'key pad-hit')
    list.append(padTarget(row('pad', tap, b), d))
  }
  return bank
}

export function sidebar() {
  const { session, view } = editor
  const main = $('#map')
  const old = $('.map-parts', main)?.scrollTop || 0
  const region = partList(session.group)
  const bar = head(
    'group-label parts-label',
    'Parts',
    gap(),
    menu('Add parallel part', partMenu, '+ Part', 'key')
  )
  const restore = rememberPath($('.signal-path', main))
  const path = pathView(get(view.part))
  const kit = session.kit && padList(main)
  const browser = div('part-browser', region, path)
  main.replaceChildren(...(kit ? [kit] : []), bar, browser, resizeRail())
  if (kit) kit.fit()
  restore(path)
  region.scrollTop = old
}
