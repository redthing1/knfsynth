import { onContext, openCommands } from '../fabric/menu.js'
import { initialSound } from '../model/library.js'
import { menu } from '../fabric/controls.js'
import { div, span, row, pressed, id, $, $$, icon, short, cmd } from '../fabric/elements.js'
import { midi } from '../fabric/parameter.js'
import { symbol } from '../fabric/symbols.js'
import { editor, get, contactOwner } from './context.js'
import { segments } from './controls.js'
import { openFile, save, playAs } from './files.js'
import { toggleMap } from './focus.js'
import { settings } from './settings.js'
import { listen, monitorName, setSolo, soloLabel } from './listening.js'
import { captureActions, captureButton, catchButton, showCapture } from './capture.js'
import { ask, say } from './messages.js'
import { setView, showWorkspace, open, openField, openPart, selectPad } from './navigation.js'
import { read, readout } from './readout.js'
import { recall } from './recall.js'
import { browse } from '../library/browser.js'

export function changeHistory(action) {
  try {
    action()
  } catch (error) {
    say(error.message)
  }
}

async function recentEdits(anchor) {
  try {
    const items = await editor.host.recent()
    if (items.length) openCommands(anchor, 'Recent edits', items)
    else say('No edits saved on this device yet')
  } catch {
    say('Could not load recent edits')
  }
}

function patchActions() {
  const s = editor.session
  const initial = initialSound(s.p.device)
  return [
    cmd(initial.title, () => changeHistory(() => s.useSound(initial.open().patch)), 'reset'),
    { ...cmd('Browse sounds…', () => browse('open')), hint: '/' },
    cmd('Save patch…', () => save()),
    cmd('Save A + B…', () => save(true)),
    ...captureActions(),
    cmd('Open patch…', () => openFile(), 'folder'),
    ...(editor.host.recent ? [cmd('Recent edits…', recentEdits)] : []),
    ...(editor.host.device
      ? []
      : [
          s.kit
            ? cmd('Play ' + s.padData.name + ' in Voice', () => playAs(s.padData))
            : cmd('Play ' + midi(editor.view.note) + ' in Drum', () => playAs())
        ]),
    cmd('Rename…', () =>
      ask('Patch name', s.p.name, (t) => s.edit('Rename patch', (p) => (p.name = t)))
    ),
    {
      ...cmd('Reset this side', () => changeHistory(() => s.reset()), 'reset'),
      hint: s.initial[s.active].name
    }
  ]
}

function renderTop() {
  const { select, cycle } = editor.documents
  const s = editor.session
  const logo = div('brand')
  logo.innerHTML =
    '<svg viewBox="0 0 69 26" aria-label="KNF"><path transform="translate(8 3) skewX(-15)" stroke="currentColor" stroke-width="3.5" stroke-linejoin="round" fill="none" stroke-linecap="round" d="M0 0V20M15 0L0 10l15 10M22 20V0l15 20V0M45 20V0h14m-14 9.5h10"/></svg>'
  const device = editor.host.device
    ? span('device-name', s.p.device)
    : segments('Instrument', ['Voice', 'Drum'], s.p.device, select)
  const preset = short('Browse sounds', span('', s.p.name), () => browse('open'), 'preset')
  preset.setAttribute('aria-haspopup', 'dialog')
  preset.append(symbol('down'))
  preset.id = 'patch'
  preset.setAttribute('aria-keyshortcuts', '/')
  preset.title = s.p.name + ' · Browse sounds (/)'
  onContext(preset, (_, point) => openCommands(preset, s.p.name, patchActions(), point))
  const file = menu('Save, open or reset', patchActions, '', 'icon file', 'folder')
  const undo = id(
    icon('Undo', 'undo', () => changeHistory(() => s.undo())),
    'undo'
  )
  const redo = id(
    icon('Redo', 'redo', () => changeHistory(() => s.undo(true))),
    'redo'
  )
  const compare = segments('Compare', ['A', 'B'], s.active === 1 ? 'B' : 'A', (_, i) =>
    s.compare(i)
  )
  for (const [i, btn] of $$('button', compare).entries()) btn.title = s.bank[i].p.name
  const cp = short(
    'Copy and switch sides',
    s.active ? 'B → A' : 'A → B',
    () => changeHistory(() => s.duplicate()),
    'flat copy-side'
  )
  const view = segments('Workspace', recall.layouts, editor.layout, (name) => setView(name))
  view.addEventListener('click', showWorkspace)
  const options = id(icon('Settings and shortcuts', 'settings', settings), 'settings')
  options.setAttribute('aria-haspopup', 'dialog')
  options.setAttribute('aria-expanded', 'false')
  const map = id(
    pressed(
      short('Show parts and routing', 'Parts', () => {
        showWorkspace()
        toggleMap()
      }),
      $('#work').classList.contains('show-map')
    ),
    'show-map'
  )
  $('#top').replaceChildren(
    row('identity', logo, map, device),
    row(
      'library',
      file,
      icon('Previous patch', 'prev', () => cycle(-1)),
      preset,
      icon('Next patch', 'next', () => cycle(1))
    ),
    row('history', undo, redo),
    row('ab', compare, cp),
    id(div('status', readout(), id(div('monitor-status'), 'monitor')), 'status'),
    row('views', view),
    row('actions', catchButton(), captureButton(), id(div('capture'), 'capture'), options)
  )
  showCapture()
  historyButtons()
  read()
  monitorLabel()
}

function showSignal() {
  const s = editor.session
  if (!s.monitor && s.soloParts) return open(editor.view.focus)
  const m = get(s.monitor) || get(s.solo)
  if (!m) return
  if (m.kind === 'pad') {
    if (m.id !== s.pad) selectPad(m.id)
    return openPart(s.recentPart)
  }
  if (s.band === 'stack') return openField(m.amp.id, 'stackDetune', false)
  if (m.kind === 'part') return s.monitor ? openField(m.amp.id, 'level', false) : openPart(m)
  const source = s.band === 'contact' ? contactOwner(m) : m
  open(source.id)
}

function monitorLabel() {
  const slot = $('#monitor')
  if (!slot) return
  const { session: s } = editor
  const m = get(s.monitor),
    solo = soloLabel()
  slot.hidden = !m && !solo
  if (slot.hidden) {
    slot.replaceChildren()
    return
  }
  const name = m ? monitorName() : 'Solo · ' + solo
  const label =
    m && solo ? 'Return to solo · ' + solo : solo ? 'Clear solo · ' + solo : 'Return to mix'
  const show = short(
    'Show ' + name,
    [m && symbol('headphones'), span('', name)],
    showSignal,
    'flat'
  )
  const clear = icon(label, 'close', () => (m ? listen('') : setSolo(s.solo)), 'icon clear-tap')
  slot.replaceChildren(show, clear)
}

function historyButtons() {
  const s = editor.session
  for (const [id, list] of [
    ['undo', s.state.past],
    ['redo', s.state.future]
  ]) {
    const b = $('#' + id)
    if (!b) continue
    b.disabled = !list.length
    b.title = (id === 'undo' ? 'Undo' : 'Redo') + (list.length ? ' · ' + list.at(-1).name : '')
  }
}

export { renderTop, monitorLabel, historyButtons }
