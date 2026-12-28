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
  $,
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
import { moduleMenu, exchangeItem, switchType } from '../workspace/module_items.js'
import { frame, part, val, param, editor } from '../workspace/context.js'
import { knob, number, choice, power, segments, pair } from '../workspace/controls.js'
import { tap } from '../workspace/listening.js'
import { live, refresh, motion } from '../workspace/live.js'
import { selectStroke, highlight, open, zoomModule, pin, setView } from '../workspace/navigation.js'
import { bankLink } from './bank.js'
import { tableLink } from './cycle_strip.js'
import { envelope } from './envelope.js'
import { scanDials, fieldDisplay } from './field.js'
import { chart } from './graph.js'
import { beatMenu } from './beats.js'
import { routing } from './operators.js'
import { unison } from './unison.js'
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
    const hit = ['A', 'B'].filter((x) => s.has(m, key, s.pad + x))
    const titles = hit.map((t) => s.padData[t === 'A' ? 'main' : 'alt'])
    if (hit.length)
      n.append(
        short(
          titles.join(' & ') + ' has a separate ' + name + ' drawing',
          titles.map((t) => t[0]).join(''),
          () => selectStroke(hit[0]),
          'flat drawing'
        )
      )
  }
}

function cap(m, big, stack) {
  const b = part(m.id),
    title = m.name
  const effects = effectsFor(b)
  const type = synths.includes(m.kind) ? synths : effects.includes(m.kind) ? effects : null
  const options = () => type.map((kind) => exchangeItem(m, kind))
  const label = type
    ? moduleMenu(
        'Exchange ' + title,
        () => (b ? scoped(options(), false) : options()),
        title,
        'flat node-title'
      )
    : button(title, () => highlight(m.id), 'flat node-title')
  if (type) label.append(symbol('down'))
  if (chain.movable(m)) label.dataset.insert = m.id
  if (title !== patchLabels[m.kind])
    label.title = title + ' · ' + patchLabels[m.kind] + ' · choose engine'
  const n = head('module-title', power(m), label)
  const homePath = chain.isInsert(m) && chain.locate(editor.session.p, m).through.at(-1)
  if (homePath) {
    const { stage, lane } = homePath
    const back = short(
      'Back to ' + stage.name + ' · ' + lane.name,
      lane.name,
      () => open(lane.id),
      'flat parent path-parent'
    )
    n.insertBefore(back, label)
  } else if ((editor.layout === 'Desk' || editor.view.together) && b) {
    const home = short(
      'See ' + b.name + ' in Rack',
      b.name,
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
  if (stack) n.append(stack.tab)
  if (synths.includes(m.kind)) {
    const sel = routing(m)
    if (sel) n.append(sel)
  }
  if (m.kind === 'amp') n.append(choice(m, 'gate', { arrows: false }))
  const scan = m.kind === 'field' || (m.kind === 'bank' && val(m, 'partials').points.length > 1)
  if (scan || m.kind === 'take') n.append(choice(m, 'clock', { arrows: false }))
  if (m.kind === 'echo' || (scan && scanDials(m).includes('time'))) n.append(beatMenu(m))
  if (m.kind === 'ladder') n.append(choice(m, 'poles', { arrows: false }))
  if (['filter', 'body', 'drive', 'chorus'].includes(m.kind))
    n.append(choice(m, m.kind === 'body' ? 'mode' : 'type', { arrows: false }))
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
  n.append(
    pinButton(m),
    menu(title + ' options', () => moduleActions(m), '', 'plain')
  )
  return n
}

function pinButton(m) {
  const keep = icon('Keep ' + m.name + ' on Desk', 'pin', () => pin(m.id), 'icon pin')
  keep.dataset.keep = m.id
  return keep
}

function filterControls(m, big) {
  const ladder = m.kind === 'ladder'
  const fields = ladder ? [pair(m, 'push'), pair(m, 'bass')] : []
  if (ladder) {
    const label = $('.pair-name', fields[0])
    label.title = 'Peak attenuation in the ladder · 0–24 dB'
    label.classList.add('pre-gain')
    const meter = span('saturation')
    label.append(meter)
    motion(label, (info) => {
      meter.style.width = clamp((info.loss?.[m.id] || 0) / 24) * 100 + '%'
    })
  }
  if (!big) return fields
  const mode = segments('Filter engine', ['SVF', 'Ladder'], ladder ? 'Ladder' : 'SVF', (_, i) =>
    switchType(m, filterEngines[i])
  )
  const btn = $$('[role=radio]', mode)[ladder ? 0 : 1]
  btn.title = 'Preview response · click to exchange both strokes'
  if (!editor.session.kit) btn.title = 'Preview response · click to exchange filter'
  for (const event of ['pointerenter', 'pointerleave', 'focus', 'blur'])
    btn.addEventListener(event, () => {
      mode
        .closest('.module')
        ?.querySelector('.plot')
        ?.compare?.(['pointerenter', 'focus'].includes(event))
    })
  return [mode, pair(m, 'trim'), ...fields]
}

function lines(m, big) {
  switch (m.kind) {
    case 'osc':
    case 'table':
      return big
        ? [pair(m, 'pitch', 'Tune', true), pair(m, 'ratio', null), pair(m, 'cents', 'Fine')]
        : [pair(m, 'pitch', 'Tune', true), pair(m, 'ratio')]
    case 'wave':
      return [
        frameSwitch(m),
        row('split-row', tap(m, 'high'), pair(m, 'split', 'Split', big)),
        ...(big ? [pair(m, 'pitch', 'Tune', true), pair(m, 'cents')] : [])
      ]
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
      return [pair(m, 'pitch', 'Tune', true), pair(m, 'motion'), ...(big ? [pair(m, 'cents')] : [])]
    case 'filter':
    case 'ladder':
      return filterControls(m, big)
    case 'room':
      return [pair(m, 'time', 'Pre'), pair(m, 'cut'), pair(m, 'width')]
    case 'chorus':
      return [pair(m, 'time'), pair(m, 'cut'), pair(m, 'feedback', 'Regen')]
    case 'echo':
      return [pair(m, 'spread', 'Offset'), pair(m, 'level', 'Return')]
    default:
      return []
  }
}

function dials(m, big) {
  const output =
    m.to || editor.session.targets.has(m.id + '.depth') ? ['depth', ['level', 'Direct']] : ['level']
  const gain = m.to ? 'depth' : 'level',
    lvl = m.to ? 'Depth' : 'Level'
  switch (m.kind) {
    case 'amp':
      return ['wait', 'level', 'pan', 'send']
    case 'osc':
    case 'table': {
      const shape = m.kind === 'osc' ? ['shape', 'skew', 'sub'] : ['seek', 'warp']
      return big
        ? [...shape, 'phase', 'width', ...output]
        : [
            ...shape,
            ...(m.to ? [['level', 'Direct']] : m.kind === 'table' ? ['width'] : []),
            [gain, lvl]
          ]
    }
    case 'wave':
      return big
        ? ['morph', 'tilt', 'odd', 'low', 'top', 'high', ...output]
        : ['morph', 'tilt', 'high', [gain, lvl]]
    case 'bank': {
      const scan = scanDials(m, big)
      if (big) scan.push('stretch')
      else if (!scan.length) scan.push('pitch')
      return [...scan, 'gain', 'tune', 'level']
    }
    case 'take':
      return ['start', 'end', 'fade', 'level']
    case 'noise':
      return ['tone', 'grain', 'level']
    case 'field':
      return [...scanDials(m, big), 'tilt', 'shift', ...(big ? ['focus', 'key'] : []), 'level']
    case 'pulse':
      return big
        ? ['density', 'bend', 'bite', 'core', 'detail', 'drift', ...output]
        : ['density', 'bend', 'bite', [gain, lvl]]
    case 'filter':
    case 'ladder':
      return ['cut', 'q', 'key', 'mix']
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
      return ['time', 'feedback', 'tone', 'width']
  }
}

function moduleBody(m, big) {
  if (m.kind === 'amp') return envelope.controls(m, big)
  const graphBlock = m.kind === 'field' ? null : div('display', chart(m)),
    columns = lines(m, big)
  if (m.kind === 'bank') graphBlock.append(bankLink(m))
  if (m.kind === 'table') graphBlock.append(tableLink(m))
  if (m.kind === 'take') graphBlock.append(takeChooser(m))
  if (m.kind === 'osc') graphBlock.append(shapes(m))
  if (big && canDrive(m)) {
    const mode = choice(m, 'restart', { arrows: false })
    columns.push(row('pair phase-start', span('pair-name', 'Start'), gap(), mode))
  }
  const mid = graphBlock ? row('module-content', graphBlock) : fieldDisplay(m, big)
  if (columns.length) mid.append(div('parameters', ...columns))
  if (big && ['wave', 'pulse'].includes(m.kind))
    graphBlock.append(row('fine-controls', pair(m, 'phase'), pair(m, 'width')))
  return mid
}

function modulePanel(m, big = false, tree = false) {
  const stack = canDrive(m) && unison(m)
  const card = panel(
    'module ' + m.kind + (big ? ' large' : '') + (synths.includes(m.kind) ? ' dotted' : ''),
    cap(m, big, stack)
  )
  card.dataset.module = m.id
  live(card, (n) => n.classList.toggle('bypassed', !val(m, 'on')))
  if (chain.isMixer(m)) {
    const nest = tree
      ? (node) => {
          const child = modulePanel(node, true, true)
          child.classList.add('nested-split')
          return child
        }
      : null
    card.append(...parallelPanel(m, nest))
    return card
  }
  const mid = moduleBody(m, big)
  const controls = []
  for (const item of dials(m, big)) {
    const [key, caption] = typeof item === 'string' ? [item] : item
    if (available(editor.session, m, key)) controls.push(knob(m, key, caption))
  }
  const bottom = row('rotaries', controls)
  card.append(mid, bottom)
  if (stack) stack.mount(card, mid)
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
