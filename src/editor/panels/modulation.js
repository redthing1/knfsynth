import { div, span, row, head, panel, gap, marker } from '../fabric/elements.js'
import { menu } from '../fabric/controls.js'
import { openMenu } from '../fabric/input.js'
import { icon as controlIcon } from '../fabric/symbols.js'
import {
  copyResponse as patchCopyResponse,
  pasteResponse as patchPasteResponse,
  uid,
  remove,
  route
} from '../model/compose.js'
import {
  copy,
  unique,
  paths,
  destinations as patchDestinations,
  title as patchTitle,
  bipolar,
  spec
} from '../model/patch.js'
import { envelope } from '../modules/envelope.js'
import { chart, canvas, curve } from '../modules/graph.js'
import { pair, slides, glyph } from '../modules/modules.js'
import { showPattern } from './pattern.js'
import { mixer, playingControls } from './performance.js'
import { repeatPreview, repeatEditor } from './repeat.js'
import { keepButton, updateStripTab, strip } from './strip.js'
import { together } from './together.js'
import { modActions, addMod, open, modMenu } from '../workspace/actions.js'
import {
  icon,
  short,
  pressed,
  cmd,
  get,
  part,
  val,
  live,
  knob,
  number,
  fader,
  choice,
  power,
  source,
  tint,
  drag,
  $,
  say,
  midi,
  color,
  segments,
  refresh
} from '../workspace/base.js'
import { editor as studio, clipboard } from '../workspace/context.js'
import { into } from '../workspace/layout.js'
import { recall } from '../workspace/recall.js'
import { resetLower } from '../workspace/resize.js'
import { math } from '../../host/wasm/module.js'
import { fixed, colors, defs, modulators, labels } from '../../knf/patch/catalog.js'

function assignments(f = studio.view.follow) {
  const { session: s } = studio
  return s.p.links.filter(
    (l) =>
      (!f.from || l.from === f.from || l.via === f.from) &&
      (!f.to || l.to === f.to) &&
      (!f.key || l.key === f.key)
  )
}

function sources() {
  return [...fixed, ...studio.session.p.mods]
}

function follow(f = {}) {
  studio.view.linkScroll = 0
  studio.view.follow = f
  studio.view.aux = 'Routes'
  studio.view.fold = false
  lower()
}

function copyResponse(l) {
  clipboard.response = patchCopyResponse(studio.session.p, l, studio.session.scopeFor(l))
  say(clipboard.response.source.name + ' copied · open another control’s modulation mark to paste')
}

function pasteResponse(f) {
  const s = studio.session
  const r = s.edit('Paste ' + clipboard.response.source.name + ' response', (p) => {
    const n = p.links.length
    const link = patchPasteResponse(p, clipboard.response, get(f.to), f.key)
    return p.links.length > n ? s.localize(link, part(f.to)?.pad) : link
  })
  into($('[data-route="' + r.id + '"]'), $('.link-list'))
}

function independent(l) {
  studio.session.edit('Separate ' + get(l.from).name, (p) => {
    const m = copy(get(l.from))
    m.id = uid(p)
    m.name = unique(p.mods, m.name)
    m.color = colors[p.mods.length % colors.length]
    p.mods.push(m)
    l.from = m.id
    studio.view.follow = { to: l.to, key: l.key }
  })
}

function actions(l) {
  const from = get(l.from)
  const list = [cmd('Copy response', () => copyResponse(l))]
  if (from.kind !== 'input' && paths(studio.session.p, l.from).length > 1)
    list.push(cmd('Give this route its own ' + from.name, () => independent(l)))
  list.push(
    cmd('Remove assignment', () => studio.session.edit('Remove assignment', (p) => remove(p, l)))
  )
  return list
}

function addLink(from, to, key) {
  const s = studio.session
  const exists = s.p.links.find((r) => r.from === from && r.to === to && r.key === key)
  studio.view.follow = { to, key }
  studio.view.aux = 'Routes'
  studio.view.fold = false
  if (exists) {
    lower()
    return
  }
  const r = s.edit('Connect ' + get(from).name, (p) =>
    s.localize(route(p, from, to, key), part(to)?.pad)
  )
  const target = $('[data-route="' + r.id + '"]')
  into(target, $('.link-list'))
  if (s.scopeFor(r))
    say('Connected on ' + (s.scope === 'A' ? s.padData.main : s.padData.alt) + ' only')
}

function connectFrom(from, to, key) {
  const items = Object.entries(defs[to.kind]).filter(([, def]) => def.span)
  return items.map(([k, def]) => cmd(def.name, () => addLink(from, to.id, k)))
}

function destinations(from) {
  const { session: s } = studio
  return patchDestinations(s.p).map((m) =>
    cmd(patchTitle(s.p, m), (anchor) => {
      const choices = connectFrom(from, m)
      openMenu(anchor, 'Destination on ' + m.name, choices, null, (i) => choices[i].action())
    })
  )
}

function modHead(m) {
  const n = live(
    short('See where ' + m.name + ' goes', '', () => follow({ from: m.id }), 'flat use-count'),
    (b) => {
      const count = paths(studio.session.p, m.id).length
      b.hidden = !count && m.kind === 'repeat'
      b.textContent = count + ' →'
    }
  )
  return head(
    'motion-header',
    source(m),
    gap(),
    m.kind === 'env' ? envelope.start(m) : null,
    n,
    power(m),
    menu(m.name + ' actions', () => modActions(m), '', 'plain')
  )
}

function modPanel(m) {
  const h = modHead(m),
    editor = panel('motion-panel inset', h)
  tint(editor, m)
  editor.dataset.module = m.id
  if (m.kind === 'repeat') {
    editor.append(repeatPreview(m))
  } else if (m.kind === 'map') {
    const keys = live(span('map-keys'), (n) => {
      n.textContent = m.input ? '' : midi(m.start) + ' → ' + midi(m.end)
    })
    editor.append(
      row(
        'mod-mid',
        div(
          'display',
          chart(m),
          row('extras map-input', choice(m, 'input', { arrows: false }), keys)
        ),
        div('mini-fields', pair(m, 'start'), pair(m, 'end'), pair(m, 'curve'))
      )
    )
  } else if (m.kind === 'env') {
    const pairs = row('env-slides', slides(m))
    editor.append(
      row(
        'mod-mid',
        div('display', chart(m), row('extras', pair(m, 'wait', 'Delay'), pair(m, 'curve', 'Bend'))),
        pairs
      )
    )
  } else {
    const choices = row(
      'extras lfo-mode',
      choice(m, 'type', { arrows: false }),
      choice(m, 'clock', { arrows: false })
    )
    const tempo = live(
      div('tempo', number(m, 'rate'), choice(m, 'division', { arrows: false })),
      (node) => {
        node.firstChild.hidden = m.clock === 3
        node.lastChild.hidden = m.clock !== 3
      }
    )
    editor.append(
      row(
        'mod-mid',
        div('display', chart(m), choices),
        div('mini-fields', tempo, pair(m, 'phase'), pair(m, 'bend'))
      )
    )
  }
  return editor
}

function macros(ms) {
  const box = panel(
    'macros',
    head(
      'motion-header',
      'Macros',
      gap(),
      icon('Add a macro', 'plus', () => addMod('macro'))
    )
  )
  const dials = row('macro-set')
  for (const m of ms) {
    const label = source(m, 'source macro-source')
    const slot = studio.session.p.automation?.indexOf(m.id) ?? -1
    label.title += slot >= 0 ? ' · Host macro ' + (slot + 1) : ' · Right-click for automation'
    label.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      const items = modActions(m)
      openMenu(label, m.name, items, null, (i) => items[i].action(label))
    })
    dials.append(div('macro', knob(m, 'value', ''), label))
  }
  box.append(dials)
  return box
}

function motions() {
  const a = studio.session.p.mods
  const r = div('motions')
  const mac = a.filter((m) => m.kind === 'macro')
  if (mac.length) r.append(macros(mac))
  for (const m of a.filter((m) => m.kind !== 'macro')) r.append(modPanel(m))
  if (!a.length) r.append(quickAdd())
  return r
}

function quickAdd() {
  return row(
    'add-mod',
    modulators.map((kind) => short('Add ' + labels[kind], '+ ' + labels[kind], () => addMod(kind)))
  )
}

function plotRoute(m) {
  const g = canvas('Drag the response curve', 'route-curve')
  const trace = g.trace()
  const bi = bipolar(get(m.from))
  live(g, () => {
    const map = { scale: val(m, 'scale'), curve: val(m, 'curve') }
    const signed = bi !== (map.scale === 1)
    trace(
      curve(75, (t) => {
        const x = math.response(map, bi ? 2 * t - 1 : t, 1, bi)
        return signed ? 0.5 - x * 0.42 : 0.92 - x * 0.84
      })
    )
  })
  drag(
    g,
    'Response curve',
    () => true,
    (q) => studio.session.update(m, 'curve', 200 * (0.5 - q.y))
  )
  return g
}

function viaChoices(l) {
  const choose = (id) => studio.session.edit('Scale modulation', () => (l.via = id))
  return [
    cmd('No scaling', () => choose('')),
    ...sources().map((src) => cmd(src.name, () => choose(src.id)))
  ]
}

function sharedFollow(l) {
  const field = choice(l, 'follow', { arrows: false })
  const help = [
    'Last keeps the newest note’s response after it ends.',
    'Held follows the newest sounding key still down.',
    'Peak takes the strongest response, including releases.'
  ].join(' ')
  const button = $('button', field)
  button.title = help
  button.setAttribute('aria-description', help)
  return row('shared-follow', span('kf-caption', defs.route.follow.name), field)
}

function linkRow(l) {
  const s = studio.session,
    src = get(l.from),
    target = get(l.to),
    via = get(l.via),
    b = part(l.to)
  const pad = s.p.pads.find((d) => d.id === b?.pad)
  const name = [pad?.name, patchTitle(s.p, target, l.key)].filter(Boolean).join(' · ')
  const go = short(
    'Reveal ' + name,
    name,
    () => {
      open(l.to, true)
      const box = $('#editors [data-knob="' + l.to + '.' + l.key + '"]')
      if (box) {
        into(box, $('#editors'))
        box.animate([{ opacity: 0.32 }, { opacity: 1 }], { duration: 360 })
      }
    },
    'key destination'
  )
  const amount = knob(l, 'amount', '', { accent: 'var(--ink)' })
  const scale = choice(l, 'scale', { arrows: false })
  const viaChoice = menu(
    'Scale this connection with another source',
    () => viaChoices(l),
    via ? '× ' + via.name : '× Via',
    'key via'
  )
  const options = menu('Connection options', () => actions(l), '', 'plain')
  if (!b) go.title += ' · shared'
  const r = tint(
    row(
      'link-row',
      row(
        'link-input',
        power(l),
        source(src),
        viaChoice,
        via ? fader(l, 'viaAmount', { horizontal: true, length: 44 }) : span('via-space'),
        scale,
        plotRoute(l)
      ),
      row(
        'link-output',
        amount,
        number(l, 'amount'),
        controlIcon('right'),
        go,
        !b && sharedFollow(l),
        options
      )
    ),
    src
  )
  r.dataset.route = l.id
  live(r, (n) => n.classList.toggle('muted', !val(l, 'on')))
  return r
}

function routeTable() {
  let f = studio.view.follow
  if (
    (f.from && !get(f.from)) ||
    (f.to && (!get(f.to) || !spec(studio.session.p, get(f.to), f.key)?.span))
  )
    studio.view.follow = f = {}
  const title = f.to
    ? patchTitle(studio.session.p, get(f.to), f.key)
    : f.from
      ? get(f.from).name
      : 'All connections'
  const top = head('link-header')
  if (f.from || f.to)
    top.append(
      short('Show all connections', 'All', () => follow()),
      controlIcon('right')
    )
  top.append(span('where', title), gap())
  if (f.to) {
    const keep = keepButton(get(f.to), f.key)
    if (keep) top.append(keep)
    if (clipboard.response)
      top.append(
        short('Paste as a new response', 'Paste ' + clipboard.response.source.name, () =>
          pasteResponse(f)
        )
      )
    top.append(
      menu(
        'Add source to ' + title,
        () => sources().map((m) => cmd(m.name, () => addLink(m.id, f.to, f.key))),
        '+ Source'
      )
    )
  } else if (f.from) top.append(menu('Assign ' + title, () => destinations(f.from), '+ Target'))
  else
    top.append(
      menu(
        'Choose a source',
        () => sources().map((m) => cmd(m.name, () => follow({ from: m.id }))),
        '+ Route'
      )
    )
  const list = div('link-list')
  const links = assignments()
  if (f.from) {
    const editors = together.button(
      title,
      links.map((l) => l.to + '.' + l.key)
    )
    if (editors) top.insertBefore(editors, top.lastChild)
  }
  for (const l of links) list.append(linkRow(l))
  if (!links.length) {
    if (f.to)
      list.append(
        row(
          'quick-sources',
          ...sources().map((m) => {
            const b = short('Connect ' + m.name, m.name, () => addLink(m.id, f.to, f.key), 'key')
            b.prepend(marker(color(m)))
            return b
          })
        )
      )
    else
      list.append(
        span(
          'quiet',
          f.from
            ? 'Choose + Target or drag ' + title + ' onto a control.'
            : 'Drag a source onto a control.'
        )
      )
  }
  if (links.length)
    top.insertBefore(span('route-count', String(links.length)), top.querySelector('.kf-slot'))
  const out = panel('connections inset', top, list)
  const source = f.from && get(f.from)
  if (modulators.includes(source?.kind)) {
    const editor = source.kind === 'macro' ? macros([source]) : modPanel(source)
    return div('route-focus', editor, out)
  }
  return out
}

function setDock(name) {
  if (name === 'Routes' && studio.view.aux === 'Routes') studio.view.follow = {}
  studio.view.aux = name
  studio.view.fold = false
  lower()
}

function peek(on) {
  const v = studio.view
  if (!on) {
    if (!v.returnTo) return
    // Releasing V during a route drag must not unmount its knob.
    if ($('#lower [data-active]')) {
      if (!v.pendingReturn)
        v.pendingReturn = requestAnimationFrame(function wait() {
          v.pendingReturn = 0
          if (v === studio.view) peek(false)
        })
      return
    }
    const previous = v.returnTo
    delete v.returnTo
    Object.assign(v, previous)
    lower()
  } else {
    if (v.pendingReturn) {
      cancelAnimationFrame(v.pendingReturn)
      v.pendingReturn = 0
    }
    const spot = studio.hover
    if (!spot || v.returnTo || !get(spot.to)) return
    v.returnTo = { aux: v.aux, fold: v.fold, follow: v.follow, linkScroll: v.linkScroll }
    follow(spot)
  }
}

function lower() {
  const s = studio.session,
    v = studio.view,
    h = $('#sources'),
    area = $('#lower')
  const names = recall.panels(s)
  if (!names.includes(v.aux)) v.aux = 'Motion'
  const n = v.aux
  const list = row(
    'source-palette',
    sources().map((m) => source(m))
  )
  const tabs = segments('Lower panel', names, n, setDock)
  const stretch = pressed(
    icon('More space for the lower panel', glyph('spacer'), () => {
      resetLower()
      v.tall = !v.tall
      v.fold = false
      lower()
    }),
    v.tall
  )
  h.replaceChildren(
    tabs,
    list,
    menu('Add modulation source', modMenu, '+ Mod'),
    stretch,
    icon(v.fold ? 'Open lower panel' : 'Fold lower panel', v.fold ? 'up' : 'down', () => {
      v.fold = !v.fold
      lower()
    })
  )
  updateStripTab()
  $('[aria-checked="true"]', tabs)?.addEventListener('click', () => {
    if (v.fold || n === 'Routes') setDock(n)
  })
  area.dataset.panel = n
  area.classList.toggle('tall', !!v.tall)
  area.hidden = v.fold
  if (n === 'Motion') area.replaceChildren(motions())
  else if (n === 'Routes') area.replaceChildren(routeTable())
  else if (n === 'Strip') area.replaceChildren(strip())
  else if (n === 'Repeat') area.replaceChildren(repeatEditor())
  else if (n === 'Pattern') showPattern()
  else area.replaceChildren(s.kit ? mixer() : playingControls())
  if (!v.fold) {
    const routes = $('.link-list', area)
    if (routes) {
      routes.scrollTop = v.linkScroll || 0
      routes.addEventListener(
        'scroll',
        () => {
          v.linkScroll = routes.scrollTop
        },
        { passive: true }
      )
    }
    const scroll = $('.motions,.strip-rail', area)
    if (scroll) {
      scroll.scrollLeft = v.scroll[n] || 0
      scroll.onscroll = () => {
        v.scroll[n] = scroll.scrollLeft
      }
    }
    if (v.follow.from) into($('[data-source="' + v.follow.from + '"]', list), list)
  }
  refresh()
}

function dragSource(e) {
  const n = e.target.closest('[data-source]')
  if (e.button !== 0 || !n || e.altKey || e.ctrlKey || e.metaKey) return
  const from = n.dataset.source,
    id = e.pointerId,
    x = e.clientX,
    y = e.clientY,
    tag = $('#drag')
  let moving = false,
    hit
  function move(ev) {
    if (ev.pointerId !== id) return
    if (!moving && Math.hypot(ev.clientX - x, ev.clientY - y) < 5) return
    if (!moving) {
      moving = true
      tag.textContent = get(from).name
      tint(tag, get(from))
      tag.hidden = false
      $('#instrument').classList.add('assigning')
      n.setPointerCapture(id)
    }
    tag.style.left = Math.min(innerWidth - tag.offsetWidth - 2, ev.clientX + 13) + 'px'
    tag.style.top = Math.max(2, ev.clientY - 30) + 'px'
    hit?.classList.remove('drop')
    hit = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-target]')
    hit?.classList.add('drop')
  }
  function end(ev) {
    if (ev.pointerId && ev.pointerId !== id) return
    window.removeEventListener('pointermove', move)
    for (const k of ['pointerup', 'pointercancel', 'blur']) window.removeEventListener(k, end)
    window.removeEventListener('keydown', escape)
    if (!moving) return
    tag.hidden = true
    $('#instrument').classList.remove('assigning')
    hit?.classList.remove('drop')
    n.addEventListener('click', (event) => event.stopImmediatePropagation(), {
      once: true,
      capture: true,
      signal: AbortSignal.timeout(150)
    })
    if (hit && ev.type === 'pointerup') addLink(from, ...hit.dataset.target.split('.'))
  }
  function escape(ev) {
    if (ev.key === 'Escape') end(ev)
  }
  window.addEventListener('pointermove', move)
  for (const k of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(k, end)
  window.addEventListener('keydown', escape)
}

export { assignments, follow, addLink, setDock, lower, dragSource, peek }
