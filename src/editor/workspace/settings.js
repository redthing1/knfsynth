import { el, head, panel, gap, icon, div, span, button, $$ } from '../fabric/elements.js'
import { popup } from '../fabric/menu.js'
import { keys, pads } from '../panels/play.js'
import { editor } from './context.js'
import { segments } from './controls.js'
import { dialog } from './messages.js'
import { themes } from './preferences.js'
import { recall } from './recall.js'

function settings(event) {
  const anchor = event.currentTarget
  const { preferences, audio } = editor
  const codes = Object.keys(themes)
  const choose = segments(
    'Theme',
    Object.values(themes),
    themes[preferences.theme],
    (_, i) => {
      preferences.theme = codes[i]
    },
    { columns: 2 }
  )
  for (const [i, item] of $$('button', choose).entries()) {
    const swatch = span('swatch')
    swatch.dataset.theme = codes[i]
    item.prepend(swatch)
  }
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
  const content = div('settings', choose, fullscreen && item(fullscreen.name, fullscreen.action), help)
  if (audio.sampleRate) {
    content.append(div('rate', audio.mode, gap(), audio.sampleRate / 1000 + ' kHz'))
  }
  const menu = popup(anchor, 'Settings', content)
}

function shortcuts() {
  const kit = editor.session.kit
  const playing = kit ? pads : keys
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
    ['Shift', kit ? 'Alternate stroke' : 'Soft note'],
    ...(kit ? [] : [['Z · X', 'Octave down · up']]),
    ['Space · Esc', 'Loop · stop all'],
    ['1 – 4', recall.layouts.join(' · ')],
    [' /   ·   [ ]', 'Find sound · previous / next'],
    ['⌘ / Ctrl O', 'Open patch'],
    ['Shift + drag', 'Fine adjustment'],
    ['Enter', 'Type value'],
    [touch ? 'Double-tap' : 'Double-click', 'Reset'],
    ['Q', 'Keep control on Strip'],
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
