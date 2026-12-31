import { waveSpread } from '../../../knf/patch/catalog.js'
import { cmd, div, gap, row, span } from '../../fabric/elements.js'
import { onContext, openCommands } from '../../fabric/menu.js'
import { editedMember, resetStackRow, stackField, stackRows } from '../../model/stack.js'
import { editor, val, stackSelection } from '../../workspace/context.js'
import { choice, fader, number, pair, segments } from '../../workspace/controls.js'
import { live, refresh } from '../../workspace/live.js'
import { phaseSetting } from '../tuning.js'
import { placement } from './spread.js'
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
  const tabs = ['Spread', 'Voices']
  if (m.kind === 'osc') tabs.push('Waves')
  const mode = segments('Unison view', tabs, tabs[0], (_, i) => show(i))
  const voices = number(m, 'unison', { arrows: true, format: (n) => '×' + n })
  const controls = [phaseStart(m), phaseSetting(m), pair(m, 'scatter'), pair(m, 'wanderRate')]
  const fields = div('parameters', row('stack-mode', mode, voices), ...controls)
  const body = row('module-content stack-content', spread, weight, fields)
  const pages = [{ scale: spread, controls }]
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
  if (mode.children[2]) {
    const waves = mode.children[2]
    waveMenu(waves, m)
    waves.title = 'Spread wave and warp across voices'
    live(waves, (tab) => tab.classList.toggle('tuned', hasSpan()))
  }

  function show(i, key) {
    state[id] = { i: 1, ...stackSelection(m), mode: tabs[i].toLowerCase() }
    if (!pages[i]) {
      const page = i === 1 ? stackEditor(m) : stackWaves(m)
      pages[i] = page
      weight.before(page.scale)
      fields.append(...page.controls)
    }
    mode.parameter.set(i, true)
    pages.forEach(({ scale, controls }, index) => {
      scale.hidden = index !== i
      for (const control of controls) control.hidden = scale.hidden
    })
    pages[i].show?.(key)
    refresh()
  }

  body.showField = (key) => {
    if (stackField(key)) show(1, key)
    else if (shapes.includes(key)) show(2)
    else if (['phase', 'restart', 'scatter', 'wanderRate', 'spreadX', 'spreadY'].includes(key))
      show(0)
  }
  const view = stackSelection(m)
  if (view) {
    const i = tabs.findIndex((tab) => tab.toLowerCase() === view.mode)
    if (i > 0) show(i)
  } else {
    const tuned = editedMember(editor.session, m)
    if (tuned) show(1, tuned)
    else if (mode.children[2] && hasSpan()) show(2)
    else show(0)
  }
  return body
}
