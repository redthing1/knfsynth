import { stackVoices, waveSpread } from '../../../knf/patch/catalog.js'
import { cmd, div, gap, row, span } from '../../fabric/elements.js'
import { onContext, openCommands } from '../../fabric/menu.js'
import {
  editedMember,
  resetStackRow,
  stackField,
  stackRows,
  stackTabs,
  inStack
} from '../../model/stack.js'
import { hasCustomStarts } from '../../model/starts.js'
import { editor, val, stackSelection } from '../../workspace/context.js'
import { choice, fader, number, pair, segments } from '../../workspace/controls.js'
import { live, refresh } from '../../workspace/live.js'
import { phaseSetting } from '../tuning.js'
import { choose, memberPicker, memberSettings } from './selection.js'
import { placement } from './spread.js'
import { stackStarts, startMenu } from './starts.js'
import { stackWaves, waveMenu } from './waves.js'
import { stackEditor } from './voices.js'

export function phaseStart(m) {
  const mode = choice(m, 'restart', { arrows: false })
  return row('pair phase-start', span('pair-name', 'Start'), gap(), mode)
}

export function unison(m) {
  const state = editor.view.frames
  const id = m.id + '.unison'
  const spread = placement(m)
  const weight = div(
    'voice-weight',
    span('', 'Outer'),
    fader(m, 'weight', { caption: '' }),
    span('', 'Inner')
  )
  const views = {
    Voices: () => stackEditor(m),
    Waves: () => stackWaves(m),
    Starts: () => stackStarts(m, phaseStart(m))
  }
  const tabs = stackTabs(m)
  const start = tabs.indexOf('Starts')
  const mode = segments('Unison view', tabs, tabs[0], (_, i) => show(i))
  const voices = number(m, 'unison', { arrows: true, format: (n) => '×' + n })
  const controls = [phaseStart(m), phaseSetting(m), pair(m, 'scatter'), pair(m, 'wanderRate')]
  const fields = div('parameters', row('stack-mode', mode), ...controls)
  const balance = div('stack-balance', voices, weight)
  const interval = live(span('stack-offset'), (node) => {
    if (node.hidden) return
    const voice = stackVoices[stackSelection(m).i]
    const text = val(m, 'unison') > 1 ? memberSettings(m, voice) : ''
    if (node.textContent !== text) node.textContent = text
  })
  const footer = row('stack-selection', memberPicker(m), interval)
  const surface = div('display stack-surface', spread, footer)
  const body = row('module-content stack-content', surface, balance, fields)
  let count
  function pick(key) {
    count = val(m, 'unison')
    const slot = stackSelection(m).i
    const field = stackField(key)
    if (field && (!field.clock || inStack(count, field.voice.slot))) choose(m, field.voice.slot)
    else if (!inStack(count, slot)) choose(m, count === 1 ? 0 : 1)
  }
  live(body, () => {
    if (count !== val(m, 'unison')) pick()
  })
  const pages = [{ scale: spread, controls, extra: interval }]
  const voicesTab = mode.children[1]
  voicesTab.title = 'Tune and mix individual voices'
  live(voicesTab, (tab) => {
    tab.classList.toggle('tuned', !!editedMember(editor.session, m))
  })
  onContext(voicesTab, (_, point) => {
    const actions = Object.keys(stackRows).map((key) =>
      cmd('Reset ' + stackRows[key] + ' on all voices', () => resetStackRow(editor.session, m, key))
    )
    openCommands(voicesTab, m.name, actions, point)
  })

  const shapes = Object.keys(waveSpread)
  const hasSpan = () =>
    shapes.some((key) => val(m, key) || editor.session.targets.has(m.id + '.' + key))
  if (m.kind === 'osc') {
    const waves = mode.children[2]
    waveMenu(waves, m)
    waves.title = 'Spread wave and warp across voices'
    live(waves, (tab) => tab.classList.toggle('tuned', hasSpan()))
  }

  const starts = mode.children[start]
  starts.title = 'Edit starting phases · Keep a played start'
  onContext(starts, (_, point) => startMenu(starts, m, point, undefined, () => show(start)))
  live(starts, (tab) => tab.classList.toggle('tuned', hasCustomStarts(editor.session, m)))

  function show(i, key) {
    state[id] = { i: 1, ...stackSelection(m), mode: tabs[i].toLowerCase() }
    pick(key)
    if (!pages[i]) {
      const page = views[tabs[i]]()
      pages[i] = page
      footer.before(page.scale)
      if (page.extra) footer.append(page.extra)
      fields.append(...page.controls)
    }
    mode.parameter.set(i, true)
    pages.forEach(({ scale, controls, extra }, index) => {
      scale.hidden = index !== i
      if (extra) extra.hidden = scale.hidden
      for (const control of controls) control.hidden = scale.hidden
    })
    pages[i].show?.(key)
    refresh()
  }

  body.showField = (key) => {
    const field = stackField(key)
    if (field) show(field.clock ? start : 1, key)
    else if (shapes.includes(key)) show(2)
    else if (['phase', 'restart', 'scatter', 'wanderRate', 'spreadX', 'spreadY'].includes(key))
      show(0)
  }
  const view = stackSelection(m)
  if (view) {
    const i = tabs.findIndex((tab) => tab.toLowerCase() === view.mode)
    show(Math.max(0, i))
  } else {
    const tuned = editedMember(editor.session, m)
    if (tuned) show(1, tuned)
    else if (m.kind === 'osc' && hasSpan()) show(2)
    else if (hasCustomStarts(editor.session, m)) show(start)
    else show(0)
  }
  return body
}
