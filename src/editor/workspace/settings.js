import { el, head, panel, gap, icon, div, row, span, button } from '../fabric/elements.js'
import { popup } from '../fabric/menu.js'
import { keys, pads } from '../panels/play.js'
import { editor } from './context.js'
import { segments } from './controls.js'
import { dialog } from './messages.js'
import { themes } from './preferences.js'
import { recall } from './recall.js'

function themePicker(preferences) {
  const codes = Object.keys(themes)
  const swatches = codes.map((code) => {
    const text = span('swatch')
    text.dataset.theme = code
    return { name: themes[code], text }
  })
  const current = span('', themes[preferences.theme])
  const choose = segments(
    'Theme',
    swatches,
    current.textContent,
    (name, i) => {
      current.textContent = name
      preferences.theme = codes[i]
    },
    { style: 'swatches' }
  )
  return div('themes', row('', 'Theme', gap(), current), choose)
}

function settings(event) {
  const anchor = event.currentTarget
  const { preferences, audio } = editor
  const item = (name, action) =>
    button(name, {
      style: 'menu-item',
      action: () => {
        menu.close()
        action()
      }
    })
  const help = item('Shortcuts', shortcuts)
  help.append(gap(), span('', '?'))
  const fullscreen = editor.host.fullscreen?.()
  const content = div(
    'settings',
    themePicker(preferences),
    fullscreen && item(fullscreen.name, fullscreen.action),
    help
  )
  if (audio.sampleRate) {
    content.append(div('rate', audio.mode, gap(), audio.sampleRate / 1000 + ' kHz'))
  }
  const menu = popup(anchor, 'Settings', content)
}

function shortcuts() {
  const kit = editor.session.kit
  const count = editor.session.p.pads.length
  const playing = kit ? pads.slice(0, count) : keys
  const touch = matchMedia('(pointer: coarse)').matches
  const rows = [
    ...(touch
      ? [
          ['Hold a dial', 'Enter a value or reset'],
          ['Selected step', 'Tap to delete · hold for options'],
          ['Slide sideways', 'Drag up or down for finer control']
        ]
      : []),
    [kit ? 'Pads' : 'Notes', playing.toUpperCase().split('').join(' ')],
    [kit ? 'Across a pad' : 'Down a key', 'Soft → hard'],
    ['Drag', kit ? '↑ Pressure · ↔ Bend' : '↑ Pressure · then ↔ Bend'],
    ['Shift', kit ? 'Alternate stroke' : 'Soft note'],
    ...(kit && count <= pads.length
      ? []
      : [['Z · X', kit ? 'Previous · next pads' : 'Octave down · up']]),
    ['Space · Esc', 'Loop · back or stop'],
    [`1 – ${recall.layouts.length}`, recall.layouts.join(' · ')],
    [' /   ·   [ ]', 'Find sound · previous / next'],
    ['⌘ / Ctrl O', 'Open patch'],
    ['Shift + drag', 'Fine adjustment'],
    ['Enter', 'Type value'],
    [touch ? 'Double-tap' : 'Double-click', 'Reset'],
    ['Q', 'Keep control on Strip'],
    ['Alt + arrows', 'Move focused editor'],
    ['Hold M', 'Listen · ←→ path · ↑↓ rows · Shift input'],
    ['Hold V', 'Show modulation at pointer'],
    ['⌘ / Ctrl Z', 'Undo · add Shift to redo'],
    ['⌘ / Ctrl S', 'Save · add Shift for A + B']
  ]
  const list = el('dl', '')
  for (const [key, action] of rows) list.append(el('dt', '', key), el('dd', '', action))
  const d = dialog(
    'Shortcuts',
    panel(
      'shortcuts',
      head(
        '',
        'Shortcuts',
        gap(),
        icon('Close', 'close', () => d.close())
      ),
      list
    )
  )
}

export { settings, shortcuts }
