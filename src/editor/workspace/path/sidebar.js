import { menu } from '../../fabric/controls.js'
import { $, div, gap, head, icon, panel, pressed, row, short, span } from '../../fabric/elements.js'
import { newPad, padActions } from '../../panels/performance.js'
import { padTarget, strike } from '../../panels/play.js'
import { ruleButton } from '../../panels/repeat.js'
import { partActions, partMenu } from '../actions.js'
import { rename } from '../commands.js'
import { editor, part, val } from '../context.js'
import { level, number, power } from '../controls.js'
import { insertButton } from '../insert_actions.js'
import { solo } from '../listening.js'
import { live } from '../live.js'
import { openField, openPart, selectPad } from '../navigation.js'
import { resizeRail } from '../resize.js'
import { into } from '../scroll.js'
import { pathView } from './map.js'

function partTarget(lane, b) {
  lane.dataset.part = b?.id || 'bus'
  lane.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.target.closest('button,input,.setting,[data-control]'))
      return
    openPart(b)
  })
  return lane
}

function groupCard(b) {
  const s = editor.session
  const name = short('Edit ' + b.name, b.name, () => openPart(b), 'flat part-name')
  name.addEventListener('dblclick', () => rename(b))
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
  const h = row(
    'part-top',
    power(b),
    name,
    gap(),
    stack,
    b.rule && ruleButton(b),
    s.group.length > 1 && number(b.amp, 'level'),
    solo(b),
    menu(b.name + ' options', () => partActions(b), '', 'plain')
  )
  const lane = partTarget(panel('map-entry', h), b)
  if (s.group.length === 1) lane.append(level(b.amp, 'level', 'part-fader'))
  live(lane, (n) => n.classList.toggle('muted', !val(b, 'on') || !s.inSolo(b)))
  return lane
}

function padList() {
  const s = editor.session
  const list = div('pads')
  s.p.pads.forEach((d, i) => {
    const b = short('Edit ' + d.name, d.name, () => selectPad(d.id, ''), 'pad-select')
    b.tabIndex = 0
    pressed(b, s.pad === d.id)
    const tap = icon('Strike ' + d.name, 'right', (e) => strike(d, e.shiftKey), 'key pad-hit')
    list.append(padTarget(row('pad', tap, b), d))
  })
  return panel(
    'pad-bank inset',
    head('group-label', 'Kit', gap(), solo(s.padData), menu('Add a drum pad', newPad, '+ Pad')),
    list
  )
}

export function sidebar() {
  const s = editor.session,
    v = editor.view
  const main = $('#map')
  const padTop = $('.pads', main)?.scrollTop || 0
  const old = $('.map-parts', main)?.scrollTop || 0
  const region = div('map-parts', s.group.map(groupCard))
  const bar = head(
    'group-label',
    s.kit ? padTarget(span('pad-name', s.padData.name), s.padData) : 'Parts',
    s.kit && menu('Pad settings', () => padActions(s.padData), '', 'plain'),
    gap(),
    menu('Add parallel part', partMenu, '+ Part', 'key')
  )
  const bus = partTarget(
    panel(
      'map-return',
      row(
        'part-top',
        short('Edit shared output', 'Shared', () => openPart(null), 'flat part-name'),
        gap(),
        insertButton(null, { name: 'Add shared insert' })
      )
    ),
    null
  )
  const previous = $('.signal-path', main)
  if (previous) $('.path-scroll', previous).clearPreview()
  const path = pathView(part(s.panelId(v.focus)))
  main.replaceChildren(...(s.kit ? [padList()] : []), bar, region, path, bus, resizeRail())
  if (previous?.dataset.owner === path.dataset.owner)
    $('.path-scroll', path).scrollTop = $('.path-scroll', previous).scrollTop
  region.scrollTop = old
  if (s.kit) {
    $('.pads', main).scrollTop = padTop
    into($('.pad[data-pad="' + s.pad + '"]'), $('.pads'))
  }
}
