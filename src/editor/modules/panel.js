import {
  shapes as patchShapes,
  defs,
  synths,
  effectsFor,
  modEffects,
  feedbackPaths,
  labels as patchLabels,
  filterEngines,
  isOscillator
} from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import {
  div,
  span,
  row,
  head,
  panel,
  gap,
  icon,
  short,
  textButton as button
} from '../fabric/elements.js'
import { canvas, curve } from '../fabric/plot.js'
import { symbol } from '../fabric/symbols.js'
import { inspectSettings } from '../workspace/model_comparison.js'
import { driveBody } from './drive.js'
import { mountParallel } from './parallel.js'
import { divider } from './division.js'
import { available } from '../model/assignment.js'
import { chain } from '../model/chain.js'
import { isFilter } from '../model/filter_path.js'
import { clamp } from '../model/patch.js'
import { scoped } from '../workspace/commands.js'
import { moduleActions } from '../workspace/actions.js'
import { moduleMenu, exchangeItems } from '../workspace/module_items.js'
import { part, val, editor, partialSelection } from '../workspace/context.js'
import { knob, number, choice, power, pair, toggle } from '../workspace/controls.js'
import { tap } from '../workspace/listening.js'
import { hasWetTrim } from '../model/levels.js'
import { matchButton } from '../workspace/level_match.js'
import { captureButton } from '../workspace/capture.js'
import { live, motion } from '../workspace/live.js'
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
import { contactDials } from './contact/state.js'
import { bankLink } from './partials/overview.js'
import { tableLink } from './table/frames.js'
import { envelope } from './envelope.js'
import { scanDials, fieldDisplay } from './field.js'
import { chart } from './graph.js'
import { compressor } from './compressor.js'
import { soundboardBody } from './soundboard.js'
import { receiveBody } from './receive.js'
import { feedbackPath } from './feedback.js'
import { lift } from './lift.js'
import { imprint } from './imprint.js'
import { mountEQ } from './eq.js'
import { filterBody } from './filter/editor.js'
import { loopMeter } from './filter/stages.js'
import { meshFields } from './filter/mesh.js'
import { spectrumButton } from './filter/spectrum.js'
import { responseButton } from './filter/path.js'
import { sourceStrip } from './source_strip.js'
import { beatMenu } from './beats.js'
import { groupInput, returnInput, bandRoute } from '../workspace/groups.js'
import { tuning, fineTuning, companion, phaseSetting } from './tuning.js'
import { modulePages } from './pages.js'
import { frameSwitch } from './harmonics.js'
import { phaseStart } from './unison/editor.js'
import { bindShapeComparison } from './waveform.js'
import { tracking } from './formant.js'
import { grainTrigger, sampleDials, sampleFields, takeChooser } from './take.js'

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

function moduleParent(m, b, driver, homePath) {
  if (driver) {
    const back = short(
      'Modulation from ' + driver.name,
      span('header-name', driver.name),
      () => open(driver.id),
      'flat parent path-parent mod-parent'
    )
    back.append('Mod')
    back.dataset.listen = driver.id
    return back
  }
  if (homePath) {
    const { stage, lane } = homePath
    if (b && stage.kind === 'groups' && lane.fx[0] === m && !chain.isMixer(m))
      return [groupInput(lane), span('connector', '›')]
    const back = short(
      'Back to ' + stage.name + ' · ' + (feedbackPaths[stage.kind] || lane.name),
      stage === lane ? '↻' : span('header-name', lane.name),
      () => open(lane.id),
      'flat parent path-parent'
    )
    if (stage === lane) back.append(span('loop-name', lane.name))
    else back.dataset.listen = lane.id
    return back
  }
  if ((editor.layout === 'Desk' || editor.view.together) && b) {
    const pad = editor.view.together?.multi && editor.session.padFor(m)
    const home = short(
      'See ' + (pad ? pad.name + ' · ' : '') + b.name + ' in Rack',
      span('header-name', pad ? pad.name : b.name),
      () => {
        setView('Rack')
        open(m.id)
      },
      'flat parent'
    )
    home.dataset.listen = (pad || b).id
    return home
  }
}

function moduleIdentity(m, homePath) {
  const b = part(m.id),
    title = m.name
  const driver = chain.modSource(b, m)
  const effects = driver ? modEffects : effectsFor(b)
  const type = synths.includes(m.kind) ? synths : effects.includes(m.kind) ? effects : null
  const options = () => exchangeItems(m, type)
  const caption = span('header-name', title)
  const label = type
    ? moduleMenu(
        'Exchange ' + title,
        () => (b ? scoped(options(), false) : options()),
        caption,
        'flat node-title'
      )
    : button(title, () => highlight(m.id), 'flat node-title', caption)
  if (type) label.append(symbol('down'))
  if (chain.reorderable(m)) label.dataset.insert = m.id
  if (m.kind === 'amp') label.title = 'Drag to move envelope'
  else if (title !== patchLabels[m.kind]) label.title = patchLabels[m.kind]
  return row('module-identity', power(m), moduleParent(m, b, driver, homePath), label)
}

function moduleSettings(m, pages, compareType) {
  const settings = row('module-settings')
  drawingLink(settings, m)
  if (m.kind === 'parallel' || isFilter(m)) {
    const combine = responseButton(m)
    if (combine) settings.append(combine)
  }
  if (m.kind === 'amp') settings.append(choice(m, 'gate', { arrows: false }))
  if (m.kind === 'comb' && available(editor.session, m, 'even'))
    settings.append(toggle(m, 'even', { text: 'Even decay', style: 'key mode-switch' }))
  if ((feedbackPaths[m.kind] && 'sync' in m) || defs[m.kind].sync?.timing === 'rate')
    settings.append(beatMenu(m))
  if (pages && !synths.includes(m.kind)) settings.append(pages.tab)
  if (m.kind === 'parallel') settings.append(divider(m))
  if (['drive', 'compressor', 'chorus', 'transpose'].includes(m.kind))
    settings.append(
      choice(m, 'type', { arrows: false, inspect: inspectSettings(m, 'type', compareType) })
    )
  if (hasWetTrim(m)) settings.append(matchButton(m))
  if (isFilter(m)) settings.append(spectrumButton(m))
  if (synths.includes(m.kind))
    settings.append(toggle(m, 'invert', { style: 'icon polarity', icon: 'polarity' }))
  return settings.childElementCount ? settings : null
}

function cap(m, big, pages, homePath, compareType) {
  const heading = row(
    'module-heading',
    moduleIdentity(m, homePath),
    moduleSettings(m, pages, compareType)
  )
  const tools = row('module-actions')
  if (!chain.isMixer(m)) tools.append(tap(m))
  if (!editor.view.together && (editor.layout === 'Rack' || editor.layout === 'Ranges')) {
    const more = short(
      big ? 'Compact ' + m.name : 'Expand ' + m.name,
      big ? '−' : '↗',
      () => zoomModule(m),
      'flat zoom'
    )
    more.dataset.zoom = m.id
    tools.append(more)
  }
  tools.append(...moduleTools(m))
  return head('module-title', heading, tools)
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
  if (isOscillator(m)) {
    const ratio = pair(m, 'ratio')
    if (big) return [tuning(m), ratio, fineTuning(m), phaseSetting(m)]
    if (m.kind === 'osc') return [tuning(m), ratio, pair(m, 'pulseMix'), pair(m, 'duty')]
    if (m.kind === 'wave')
      return [frameSwitch(m), ratio, row('split-row', tap(m, 'band'), pair(m, 'split'))]
    if (m.kind === 'pulse') return [tuning(m), ratio, pair(m, 'motion')]
    return [tuning(m), ratio]
  }
  switch (m.kind) {
    case 'bank':
      return big
        ? [
            pair(m, 'pitch', 'Tune', true),
            pair(m, 'cents'),
            ...(scanDials(m).includes('follow')
              ? [pair(m, 'root', 'Root', true), pair(m, 'follow')]
              : [])
          ]
        : []
    case 'take':
      return sampleFields(m, big)
    case 'bow':
      return [
        pair(m, 'pitch', 'Tune', true),
        pair(m, 'ratio'),
        fineTuning(m),
        ...(!big ? [pair(m, 'decay')] : [])
      ]
    case 'noise':
      return [choice(m, 'color', { arrows: false }), pair(m, 'seed', 'Seed', true)]
    case 'mesh':
      return meshFields(m)
    case 'comb':
      return [
        pair(m, 'tap'),
        pair(m, 'ratio'),
        ...(available(editor.session, m, 'key') ? [pair(m, 'key')] : [])
      ]
    case 'string':
      return !big && available(editor.session, m, 'key') ? [pair(m, 'key')] : []
    case 'room':
      return [pair(m, 'time', 'Pre'), pair(m, 'cut'), pair(m, 'width')]
    case 'chorus':
      return [pair(m, 'time'), pair(m, 'cut'), pair(m, 'feedback', 'Regen')]
    case 'echo':
      return [choice(m, 'type', { arrows: false }), pair(m, 'spread'), pair(m, 'level', 'Wet')]
    default:
      return []
  }
}

function toneDials(m, big) {
  switch (m.kind) {
    case 'osc':
      return big
        ? ['shape', 'skew', 'charge', 'pulseMix', 'duty', 'sub']
        : ['shape', 'skew', 'charge', 'sub']
    case 'table':
      return ['seek', ...(val(m, 'cycles').rows.length > 1 ? ['row'] : []), 'odd', 'warp']
    case 'formant':
      return ['centre', 'bandwidth', 'core']
    case 'wrap':
      return ['symmetry', 'turns', 'core']
    case 'fmo':
      return ['feedback', 'core']
    case 'wave':
      return big ? ['morph', 'tilt', 'odd', 'low', 'top'] : ['morph', 'tilt', 'odd']
    case 'bank': {
      const scan = scanDials(m, big).filter((key) => key !== 'follow')
      if (big && scan.length) scan.push('stagger')
      if (big) scan.push('stretch')
      else if (!scan.length) scan.push('pitch')
      return [...scan, 'gain', 'tune', 'air', ...(big ? ['airWidth'] : [])]
    }
    case 'take':
      return sampleDials(m, big)
    case 'bow':
      return ['speed', 'force', 'position', 'damp', ...(big ? ['decay'] : [])]
    case 'noise':
      return ['tone', 'grain']
    case 'soundboard':
      return ['shift', 'decay', 'position', 'damp', ...(big ? ['stiffness'] : [])]
    case 'receive':
      return ['size', 'wait', 'root', 'track']
    case 'dust':
      return ['rate', 'scatter', 'size']
    case 'contact':
      if (!big && val(m, 'clock')) return contactDials(big)
      return [...contactDials(big), 'texture']
    case 'field':
      return [...scanDials(m, big), 'ridges', 'tilt', 'shift', ...(big ? ['focus', 'key'] : [])]
    case 'pulse':
      return big
        ? ['density', 'bend', 'bite', 'core', 'detail', 'drift']
        : ['density', 'bend', 'bite']
  }
}

function dials(m, big) {
  switch (m.kind) {
    case 'amp':
      return ['wait', 'pitch', 'velocityOut', 'pan', ['level', 'Out']]
    case 'sweep':
      return big ? ['cut', 'q', 'morph', 'band', 'key', 'mix'] : ['cut', 'q', 'morph', 'mix']
    case 'junction':
      return big ? ['cut', 'q', 'morph', 'key', 'mix'] : ['cut', 'q', 'morph', 'mix']
    case 'rise':
      return big ? ['cut', 'q', 'lift', 'key', 'mix'] : ['cut', 'q', 'lift', 'mix']
    case 'edge':
      return big
        ? ['cut', 'q', 'load', 'bias', 'clip', 'key', 'mix']
        : ['cut', 'q', 'load', 'bias', 'clip', 'mix']
    case 'transistor':
      return big
        ? ['cut', 'q', 'feedback', 'bias', 'bass', 'key', 'mix']
        : ['cut', 'q', 'feedback', 'bias', 'key', 'mix']
    case 'ladder':
    case 'cascade':
    case 'diode':
      return big ? ['cut', 'q', 'bass', 'key', 'mix'] : ['cut', 'q', 'key', 'mix']
    case 'filter':
      return ['cut', 'q', 'key', 'mix']
    case 'snare':
      return ['tune', 'threshold', 'decay', ['bite', 'Hard'], 'spread', 'mix']
    case 'mesh':
      return ['coupling', 'decay', 'loopDrive', 'damp', 'key', 'mix']
    case 'comb':
      return ['tune', 'feedback', 'loopDrive', 'damp', 'stretch', 'mix']
    case 'string':
      return big
        ? ['tune', 'decay', 'damp', ['stiffness', 'Stiff'], 'position', 'key', 'mix']
        : ['tune', 'decay', 'damp', ['stiffness', 'Stiff'], 'mix']
    case 'body':
      return big
        ? ['tune', 'decay', 'damp', 'position', 'stretch', 'key', 'mix']
        : ['tune', 'decay', 'damp', 'mix']
    case 'drive':
      return ['drive', 'tilt', 'tone', 'trim', 'mix']
    case 'compressor':
      return ['threshold', 'ratio', 'a', 'r', 'mix', 'trim']
    case 'lift':
      return ['mix', 'speed', 'up', 'down', 'threshold', 'trim']
    case 'imprint':
      return ['shift', 'depth', 'r', 'motion', 'mix']
    case 'room':
      return ['size', 'bloom', 'decay', 'damp', 'motion', 'mix']
    case 'chorus':
      return ['rate', 'depth', 'spread', 'mix']
    case 'shifter':
      return ['shift', 'spread', 'feedback', 'mix']
    case 'phaser':
      return ['cut', 'spread', 'q', 'notches', 'mix']
    case 'diffuser':
      return ['time', 'density', 'balance', 'mix']
    case 'convolve':
      return ['start', 'time', 'pitch', 'fade', 'mix']
    case 'transpose':
      return ['tune', 'time', 'blur', 'mix']
    case 'echo':
      return ['time', 'feedback', 'tone', 'width', 'mix']
    case 'trails':
      return ['time', 'feedback', 'spread', 'mix']
  }
}

function moduleBody(m, big) {
  if (m.kind === 'soundboard') return soundboardBody(m)
  if (m.kind === 'receive') return receiveBody(m)
  if (m.kind === 'compressor') return compressor(m)
  if (m.kind === 'drive') return driveBody(m)
  if (m.kind === 'lift') return lift(m)
  if (m.kind === 'imprint') return imprint(m)
  if (m.kind === 'amp') return envelope.controls(m, big)
  if (filterEngines.includes(m.kind)) return filterBody(m, big)
  if (m.kind === 'contact') return contactBody(m, big)
  const graphBlock = m.kind === 'field' ? null : div('display', chart(m)),
    columns = lines(m, big)
  if (feedbackPaths[m.kind]) graphBlock.append(feedbackPath(m))
  if (big && m.kind === 'formant') graphBlock.append(tracking(m))
  if (m.kind === 'bank') graphBlock.append(bankLink(m))
  if (m.kind === 'table') graphBlock.append(tableLink(m))
  if (m.kind === 'take') graphBlock.append(takeChooser(m, big))
  const choices = graphBlock?.firstElementChild?.waveStops
  if (choices) {
    const sub = m.kind === 'osc' && companion(m)
    graphBlock.append(row('cycles', choices, big && sub))
    if (!big && sub) columns.push(sub)
  }
  if (big && isOscillator(m)) columns.push(phaseStart(m))
  const mid = graphBlock ? row('module-content', graphBlock) : fieldDisplay(m, big)
  if (columns.length) {
    const fields = div('parameters', ...columns)
    mid.append(fields)
    graphBlock?.firstElementChild?.attachFields?.(mid, fields)
  }
  if (!big && m.kind === 'wave') graphBlock.append(bandRoute(m, true))
  if (big && m.kind === 'wave')
    graphBlock.append(
      row(
        'split-edit',
        frameSwitch(m),
        tap(m, 'band'),
        number(m, 'split', { arrows: true }),
        bandRoute(m, true)
      )
    )
  if (big && m.kind === 'pulse') graphBlock.append(pair(m, 'motion'))
  return mid
}

function modulePanel(m, big = false, tree = false) {
  const pages = modulePages(m, toneDials)
  const mid = chain.isMixer(m) || m.kind === 'eq' ? null : moduleBody(m, big)
  const homePath = chain.isInsert(m) ? chain.locate(editor.session.p, m).through.at(-1) : null
  const card = panel(
    'module ' + m.kind + (big ? ' large' : '') + (synths.includes(m.kind) ? ' dotted' : ''),
    cap(m, big, pages, homePath, mid?.compareType)
  )
  card.dataset.module = m.id
  live(card, (n) => n.classList.toggle('bypassed', !val(m, 'on')))
  if (chain.isMixer(m)) return mountParallel(card, m, tree ? splitTools : null)
  const source = synths.includes(m.kind) && sourceStrip(m, pages)
  if (source) card.append(source.tools)
  if (homePath?.stage.kind === 'groups' && homePath.lane.fx[0] === m && !part(m.id))
    card.append(returnInput(homePath.lane))
  if (m.kind === 'eq') return mountEQ(m, card)
  const controls = []
  const tone = source?.readers ?? []
  const strip = source ? [...toneDials(m, big), ...source.mix] : dials(m, big)
  if (m.driver) strip.splice(1, 0, ['fm', 'FM'])
  for (const item of strip) {
    const [key, caption, model = m] = typeof item === 'string' ? [item] : item
    if (!available(editor.session, model, key)) continue
    const control = key === 'velocityOut' ? envelope.velocity(model) : knob(model, key, caption)
    if (key === 'loopDrive') loopMeter(model, control)
    controls.push(control)
    if (pages && !pages.shared(key)) tone.push(control)
  }
  const bottom = row('rotaries', controls)
  if (source || m.kind === 'amp') bottom.classList.add('with-mix')
  card.append(mid)
  if (m.kind === 'take') {
    const trigger = grainTrigger(m)
    if (trigger) {
      card.append(trigger)
      tone.push(trigger)
    }
  }
  card.append(bottom)
  if (m.kind === 'osc') bindShapeComparison(card)
  if (m.kind === 'bank')
    mid.showField = (key) => {
      if (['firstPan', 'lastPan', 'air', 'airWidth', 'life'].includes(key)) {
        partialSelection(m, true).mode = key === 'life' ? 'Ring' : 'Group'
        openDrawing(m)
      } else if (['window', 'centre', 'radius', 'tracking'].includes(key)) openDrawing(m)
    }
  if (pages) pages.mount(card, mid, bottom, tone)
  else if (mid.showField) card.showField = mid.showField
  return card
}

function busPanel() {
  const p = editor.session.p
  const card = panel(
    'module final inset',
    head(
      'module-title',
      'Output',
      gap(),
      captureButton(),
      number(p.main, 'tune'),
      pinButton(p.main)
    )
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
