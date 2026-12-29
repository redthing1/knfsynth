import { portName } from '../workspace/ports.js'
import { separated, restName } from '../model/outlets.js'
import {
  shapes as patchShapes,
  synths,
  effectsFor,
  labels as patchLabels,
  filterEngines,
  waveStops,
  canDrive
} from '../../knf/patch/catalog.js'
import { group, menu } from '../fabric/controls.js'
import {
  div,
  span,
  row,
  head,
  panel,
  gap,
  $$,
  icon,
  short,
  textButton as button
} from '../fabric/elements.js'
import { canvas, curve } from '../fabric/plot.js'
import { symbol } from '../fabric/symbols.js'
import { parallelPanel } from './parallel.js'
import { available } from '../model/assignment.js'
import { chain } from '../model/chain.js'
import { clamp } from '../model/patch.js'
import { scoped } from '../workspace/commands.js'
import { moduleActions } from '../workspace/actions.js'
import { moduleMenu, exchangeItems } from '../workspace/module_items.js'
import { frame, part, val, param, editor, tableGroupName } from '../workspace/context.js'
import { knob, number, choice, power, segments, pair } from '../workspace/controls.js'
import { tap } from '../workspace/listening.js'
import { live, refresh, motion } from '../workspace/live.js'
import {
  selectPad,
  highlight,
  open,
  openDrawing,
  zoomModule,
  pin,
  setView
} from '../workspace/navigation.js'
import { contactBody } from './contact/overview.js'
import { bankLink } from './partials/overview.js'
import { tableLink } from './table/frames.js'
import { envelope } from './envelope.js'
import { scanDials, fieldDisplay } from './field.js'
import { chart } from './graph.js'
import { filterBody } from './filter/editor.js'
import { responseButton } from './filter/path.js'
import { filterTargets } from './filter/input.js'
import { beatMenu } from './beats.js'
import { routing } from './operators.js'
import {
  sourceOutputs,
  groupInput,
  returnInput,
  bandRoute,
  bandOutputs
} from '../workspace/groups.js'
import { insertButton, bandEffect } from '../workspace/insert_actions.js'
import { tuning, companion } from './tuning.js'
import { modulePages } from './pages.js'
import { tracking } from './formant.js'
import { takeChooser } from './take.js'

const waveIcons = ['sine', 'triangle', 'saw', 'square', 'bend']
const stops = waveStops.map((name, i) => ({ name, icon: waveIcons[i], text: '' }))
function shapes(m) {
  return group(param(m, 'shape'), { style: 'shapes', options: stops })
}

function frameSwitch(m) {
  const labels = ['A', 'B', 'Split']
  const s = segments('Edit spectrum', labels, labels[frame(m)], (label, i) => {
    editor.view.frames[m.id] = i
    refresh()
  })
  for (const [i, b] of $$('[role=radio]', s).entries())
    b.title =
      i === 2 ? 'Drag in the graph to set the first harmonic sent' : 'Draw spectrum ' + labels[i]
  return s
}

function drawingLink(n, m) {
  const shape = patchShapes[m.kind],
    s = editor.session
  if (!shape || !s.applies(m)) return
  const { key, name } = shape
  if (s.local)
    n.append(
      live(
        icon(
          'Return ' + name + ' to shared drawing',
          'links',
          () => s.clearLocal(m, key),
          'icon drawing'
        ),
        (b) => {
          b.hidden = !s.has(m, key)
        }
      )
    )
  else {
    const pad = s.padFor(m)
    const hit = ['A', 'B'].filter((x) => s.has(m, key, pad.id + x))
    const titles = hit.map((t) => pad[t === 'A' ? 'main' : 'alt'])
    if (hit.length)
      n.append(
        short(
          titles.join(' & ') + ' has a separate ' + name + ' drawing',
          titles.map((t) => t[0]).join(''),
          () => selectPad(pad.id, hit[0]),
          'flat drawing'
        )
      )
  }
}

function cap(m, big, pages, homePath) {
  const b = part(m.id),
    title = m.name
  const effects = effectsFor(b)
  const type = synths.includes(m.kind) ? synths : effects.includes(m.kind) ? effects : null
  const options = () => exchangeItems(m, type)
  const label = type
    ? moduleMenu(
        'Exchange ' + title,
        () => (b ? scoped(options(), false) : options()),
        title,
        'flat node-title'
      )
    : button(title, () => highlight(m.id), 'flat node-title')
  if (type) label.append(symbol('down'))
  if (chain.reorderable(m)) label.dataset.insert = m.id
  if (m.kind === 'amp') label.title = 'Drag to move envelope'
  else if (title !== patchLabels[m.kind]) label.title = patchLabels[m.kind]
  const n = head('module-title', power(m), label)
  if (homePath) {
    const { stage, lane } = homePath
    const back = short(
      'Back to ' + stage.name + ' · ' + lane.name,
      lane.name,
      () => open(lane.id),
      'flat parent path-parent'
    )
    if (b && stage.kind === 'groups' && lane.fx[0] === m && !chain.isMixer(m)) {
      n.insertBefore(groupInput(lane), label)
      n.insertBefore(span('connector', '›'), label)
    } else n.insertBefore(back, label)
  } else if ((editor.layout === 'Desk' || editor.view.together) && b) {
    const pad = editor.view.together?.multi && editor.session.padFor(m)
    const home = short(
      'See ' + (pad ? pad.name + ' · ' : '') + b.name + ' in Rack',
      pad ? pad.name : b.name,
      () => {
        setView('Rack')
        open(m.id)
      },
      'flat parent'
    )
    n.insertBefore(home, label)
  }
  n.append(gap())
  drawingLink(n, m)
  if (m.kind === 'parallel' || filterEngines.includes(m.kind)) {
    const combine = responseButton(m)
    if (combine) n.append(combine)
  }
  if (m.kind === 'amp') n.append(choice(m, 'gate', { arrows: false }))
  if (m.kind === 'echo') n.append(beatMenu(m))
  if (m.kind === 'body') n.append(pages.tab)
  if (m.kind === 'drive' || m.kind === 'chorus') n.append(choice(m, 'type', { arrows: false }))
  if (!chain.isMixer(m)) n.append(tap(m))
  if (!editor.view.together && (editor.layout === 'Rack' || editor.layout === 'Ranges')) {
    const more = short(
      big ? 'Compact ' + m.name : 'Expand ' + m.name,
      big ? '−' : '↗',
      () => zoomModule(m),
      'flat zoom'
    )
    more.dataset.zoom = m.id
    n.append(more)
  }
  n.append(...moduleTools(m))
  return n
}

function moduleTools(m) {
  return [pinButton(m), menu(m.name + ' options', () => moduleActions(m), '', 'plain')]
}

function splitTools(m) {
  return [power(m), ...moduleTools(m)]
}

function pinButton(m) {
  const keep = icon('Keep ' + m.name + ' on Desk', 'pin', () => pin(m.id), 'icon pin')
  keep.dataset.keep = m.id
  return keep
}

function lines(m, big) {
  switch (m.kind) {
    case 'osc':
    case 'formant':
    case 'table':
      return big
        ? [tuning(m), pair(m, 'ratio', null), pair(m, 'cents', 'Fine')]
        : [tuning(m), pair(m, 'ratio')]
    case 'wave':
      return big
        ? [tuning(m), pair(m, 'cents'), pair(m, 'phase')]
        : [frameSwitch(m), row('split-row', tap(m, 'high'), pair(m, 'split'))]
    case 'bank':
      return big
        ? [
            pair(m, 'pitch', 'Tune', true),
            pair(m, 'cents'),
            ...(scanDials(m).includes('follow') ? [pair(m, 'root', 'Root', true)] : [])
          ]
        : []
    case 'take':
      return big
        ? [
            pair(m, 'root', 'Root', true),
            pair(m, 'pitch', 'Tune', true),
            pair(m, 'cents'),
            pair(m, 'track')
          ]
        : [pair(m, 'pitch', 'Tune', true), pair(m, 'track')]
    case 'noise':
      return [choice(m, 'color', { arrows: false }), pair(m, 'seed', 'Seed', true)]
    case 'pulse':
      return big ? [tuning(m), pair(m, 'cents'), pair(m, 'phase')] : [tuning(m), pair(m, 'motion')]
    case 'string':
      return !big && available(editor.session, m, 'key') ? [pair(m, 'key')] : []
    case 'room':
      return [pair(m, 'time', 'Pre'), pair(m, 'cut'), pair(m, 'width')]
    case 'chorus':
      return [pair(m, 'time'), pair(m, 'cut'), pair(m, 'feedback', 'Regen')]
    case 'echo':
      return [pair(m, 'spread', 'Offset'), pair(m, 'level', 'Wet')]
    default:
      return []
  }
}

function toneDials(m, big) {
  switch (m.kind) {
    case 'osc':
    case 'table': {
      const shape =
        m.kind === 'osc'
          ? ['shape', 'skew', 'sub']
          : ['seek', ...(val(m, 'cycles').rows.length > 1 ? ['row'] : []), 'odd', 'warp']
      return big ? [...shape, 'phase'] : shape
    }
    case 'formant':
      return big ? ['centre', 'bandwidth', 'core', 'phase'] : ['centre', 'bandwidth', 'core']
    case 'wave':
      return big ? ['morph', 'tilt', 'odd', 'low', 'top'] : ['morph', 'tilt', 'odd']
    case 'bank': {
      const scan = scanDials(m, big)
      if (big) scan.push('stretch')
      else if (!scan.length) scan.push('pitch')
      return [...scan, 'gain', 'tune']
    }
    case 'take':
      return ['start', 'end', 'fade']
    case 'noise':
      return ['tone', 'grain']
    case 'contact':
      return big ? ['pitch', 'track', 'stretch', 'touch'] : ['pitch', 'stretch', 'touch']
    case 'field':
      return [...scanDials(m, big), 'ridges', 'tilt', 'shift', ...(big ? ['focus', 'key'] : [])]
    case 'pulse':
      return big
        ? ['density', 'bend', 'bite', 'core', 'detail', 'drift']
        : ['density', 'bend', 'bite']
  }
}

function dials(m, big) {
  if (synths.includes(m.kind)) {
    const linked = m.to || editor.session.targets.has(m.id + '.depth')
    const mix = linked ? ['depth', 'pan', ['level', 'Direct']] : ['pan', 'level']
    return [...toneDials(m, big), ...mix]
  }
  switch (m.kind) {
    case 'amp':
      return ['wait', 'pitch', 'level', 'pan']
    case 'sweep':
      return big ? ['cut', 'q', 'morph', 'band', 'key', 'mix'] : ['cut', 'q', 'morph', 'mix']
    case 'edge':
      return big ? ['cut', 'q', 'clip', 'key', 'mix'] : ['cut', 'q', 'clip', 'mix']
    case 'transistor':
      return big
        ? ['cut', 'q', 'feedback', 'bass', 'key', 'mix']
        : ['cut', 'q', 'feedback', 'key', 'mix']
    case 'ladder':
      return big ? ['cut', 'q', 'bass', 'key', 'mix'] : ['cut', 'q', 'key', 'mix']
    case 'filter':
      return ['cut', 'q', 'key', 'mix']
    case 'string':
      return big
        ? ['tune', 'decay', 'damp', 'position', 'key', 'mix']
        : ['tune', 'decay', 'damp', 'mix']
    case 'body':
      return big
        ? ['tune', 'decay', 'damp', 'position', 'stretch', 'key', 'mix']
        : ['tune', 'decay', 'damp', 'mix']
    case 'drive':
      return ['drive', 'tone', 'trim', 'mix']
    case 'room':
      return ['size', 'decay', 'damp', 'mix']
    case 'chorus':
      return ['rate', 'depth', 'spread', 'mix']
    case 'echo':
      return ['time', 'feedback', 'tone', 'width', 'mix']
  }
}

function moduleBody(m, big) {
  if (m.kind === 'amp') return envelope.controls(m, big)
  if (filterEngines.includes(m.kind)) return filterBody(m, big)
  if (m.kind === 'contact') return contactBody(m, big)
  const graphBlock = m.kind === 'field' ? null : div('display', chart(m)),
    columns = lines(m, big)
  if (big && m.kind === 'formant') graphBlock.append(tracking(m))
  if (m.kind === 'bank') graphBlock.append(bankLink(m))
  if (m.kind === 'table') graphBlock.append(tableLink(m))
  if (m.kind === 'take') graphBlock.append(takeChooser(m))
  if (m.kind === 'osc') {
    const sub = companion(m)
    graphBlock.append(row('cycles', shapes(m), big && sub))
    if (!big && sub) columns.push(sub)
  }
  if (big && canDrive(m)) {
    const mode = choice(m, 'restart', { arrows: false })
    columns.push(row('pair phase-start', span('pair-name', 'Start'), gap(), mode))
  }
  const mid = graphBlock ? row('module-content', graphBlock) : fieldDisplay(m, big)
  if (columns.length) mid.append(div('parameters', ...columns))
  if (!big && m.kind === 'wave') graphBlock.append(bandRoute(m, true))
  if (big && m.kind === 'wave')
    graphBlock.append(
      row(
        'split-edit',
        frameSwitch(m),
        tap(m, 'high'),
        number(m, 'split', { arrows: true }),
        bandRoute(m, true)
      )
    )
  if (big && m.kind === 'pulse') graphBlock.append(pair(m, 'motion'))
  return mid
}

function outputMenu(name, options, label) {
  const target = menu(name, options, span('destination', label), 'key source-out')
  target.append(symbol('down'))
  target.title = name + ' · ' + label
  return target
}

function sourceTools(m, pages) {
  const b = part(m.id)
  const { current, output, options } = sourceOutputs(m, b)
  const tools = row('source-tools')
  if (pages) tools.append(pages.tab)
  const scan = m.kind === 'field' || (m.kind === 'bank' && val(m, 'partials').points.length > 1)
  if (scan || m.kind === 'take') tools.append(choice(m, 'clock', { arrows: false }))
  if (scan && scanDials(m).includes('time')) tools.append(beatMenu(m))
  const links = routing(m)
  if (links) tools.append(links)
  const driven = filterTargets(m)
  if (driven) tools.append(driven)
  const label = separated(m) ? restName(m) + ' → ' + output : output
  const target = outputMenu('Output of ' + portName(m), options, label)
  const scope = current || m
  const ins = insertButton(scope, {
    name: 'Process ' + portName(scope) + ' before amp'
  })
  tools.append(gap(), span('connector', '→'))
  if (m.kind === 'table' && val(m, 'cycles').group) {
    const port = bandOutputs(m, b)
    const band = outputMenu(portName(m, true) + ' output', port.options, port.output)
    tools.append(
      span('main-outlet', target, ins),
      span('group-outlet', band, bandEffect(m, tableGroupName(m, true)))
    )
  } else tools.append(target, ins)
  return tools
}

function modulePanel(m, big = false, tree = false) {
  const pages = modulePages(m)
  const homePath = chain.isInsert(m) ? chain.locate(editor.session.p, m).through.at(-1) : null
  const card = panel(
    'module ' + m.kind + (big ? ' large' : '') + (synths.includes(m.kind) ? ' dotted' : ''),
    cap(m, big, pages, homePath)
  )
  card.dataset.module = m.id
  live(card, (n) => n.classList.toggle('bypassed', !val(m, 'on')))
  if (chain.isMixer(m)) {
    card.append(...parallelPanel(m, tree ? splitTools : null))
    return card
  }
  if (synths.includes(m.kind)) card.append(sourceTools(m, pages))
  if (homePath?.stage.kind === 'groups' && homePath.lane.fx[0] === m && !part(m.id))
    card.append(returnInput(homePath.lane))
  const mid = moduleBody(m, big)
  const controls = []
  const tone = []
  const strip = dials(m, big)
  if (m.driver) strip.splice(1, 0, ['fm', 'FM'])
  for (const item of strip) {
    const [key, caption] = typeof item === 'string' ? [item] : item
    if (!available(editor.session, m, key)) continue
    const control = knob(m, key, caption)
    controls.push(control)
    if (pages && !pages.shared(key)) tone.push(control)
  }
  const bottom = row('rotaries', controls)
  card.append(mid, bottom)
  if (m.kind === 'bank')
    card.showField = (key) => {
      if (['window', 'centre', 'radius', 'tracking', 'life'].includes(key)) openDrawing(m)
    }
  if (pages) pages.mount(card, mid, bottom, tone)
  return card
}

function busPanel() {
  const p = editor.session.p
  const card = panel(
    'module final inset',
    head('module-title', 'Output', gap(), number(p.main, 'tune'), pinButton(p.main))
  )
  card.dataset.module = p.main.id
  const plot = canvas('Live output waveform', 'bipolar scope')
  const trace = plot.trace()
  motion(plot, (msg) => {
    const a = editor.audio.scope
    trace(
      !msg || msg.peak < 0.0001
        ? 'M0 50H360'
        : curve(360, (t) => 0.5 - clamp(a[Math.floor(t * 1023)] * 1.4, -0.48, 0.48))
    )
  })
  trace('M0 50H360')
  card.append(
    row('module-content', div('display', plot)),
    row('rotaries', knob(p.main, 'stereo'), knob(p.main, 'level'))
  )
  return card
}

function fullEditor(m, tree = false) {
  return m.kind === 'main' ? busPanel() : modulePanel(m, true, tree)
}

export { modulePanel, fullEditor, busPanel, drawingLink }
