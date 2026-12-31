import {
  cmd,
  div,
  gap,
  head,
  icon,
  mark,
  panel,
  row,
  span,
  textButton
} from '../fabric/elements.js'
import { addFiles } from '../model/library.js'
import { drawings } from '../model/drawings.js'
import { meterName } from '../model/meter.js'
import { editor } from '../workspace/context.js'
import { segments } from '../workspace/controls.js'
import { dialog, say } from '../workspace/messages.js'
import { borrow } from './borrow.js'
import { borrowModule, moduleTarget } from './borrow_module.js'
import { suggestedSide } from './collection.js'
import { picker } from './picker.js'
import { openSound } from './open.js'
import { trySound } from './try_sound.js'

export function drawingCommand(m) {
  const shape = drawings[m.kind]
  if (shape) return cmd('Borrow ' + shape.name + '…', () => browse('drawing', m), 'folder')
}

export function drawingButton(m) {
  const command = drawingCommand(m)
  return icon(command.name, command.icon, command.action, 'icon borrow-drawing')
}

export function browse(initial, receiver) {
  const { session, documents, preferences } = editor
  if ([...session.state.takes.values()].some((t) => t.recording))
    return say('Finish MIDI capture first')
  const into = moduleTarget(initial, receiver)
  function sources() {
    const entries = documents.sources(null)
    return into ? into.entries(entries) : entries
  }
  const modes = into
    ? { [initial]: into.title }
    : { open: 'Open', try: 'Try pattern', parts: 'Borrow parts', pad: 'Borrow pad' }
  if (!session.kit) delete modes.pad
  if (!session.p.seq.events.length) delete modes.try
  if (!Object.hasOwn(modes, initial)) return say('Add notes in Pattern first')

  let pane, choice
  const tabs = into
    ? span('library-title', into.title)
    : segments('Sound browser', Object.values(modes), modes[initial], (_, i) =>
        mount(Object.keys(modes)[i])
      )
  let reading, offered
  const add = icon('Add files to Personal…', 'folder', pickFiles)
  const message = span('library-name')
  const report = textButton('Show Personal', showFiles, 'key library-report', message)
  const sounds = picker(
    sources(),
    preferences,
    {
      select: choose,
      enter: () => pane.enter(),
      inspect: () => (pane.inspect || pane.enter)(),
      hear: () => pane.audition?.(),
      commands
    },
    add
  )
  const bar = head('library-bar')
  const body = div('library-content')
  const target = span('library-target')
  const cancel = textButton('Cancel', close)
  const footer = row('library-actions')
  const content = panel(
    'sound-browser',
    head('', tabs, gap(), target, report, icon('Close', 'close', close)),
    div('library-body', sounds.tree, sounds.node, body),
    footer
  )
  const modal = dialog(session.p.device + ' library', content)

  function commands(entry, pick) {
    if (into)
      return [
        cmd('Show ' + into.title.toLowerCase(), () => {
          pick()
          pane.enter()
        })
      ]
    const items = []
    for (const [i, name] of Object.keys(modes).entries()) {
      if (entry.device !== session.p.device && name !== 'parts') continue
      items.push(
        cmd(modes[name], () => {
          pick()
          tabs.parameter.set(i)
          if (name === 'open') pane.enter()
        })
      )
    }
    return items
  }

  function close() {
    if (!pane) return
    reading?.abort()
    pane.dispose()
    pane = null
    sounds.dispose()
    if (modal.open) modal.close()
  }

  async function pickFiles() {
    add.disabled = true
    try {
      const files = await editor.host.files.patches()
      if (!files.length || !modal.open) return
      reading = new AbortController()
      target.hidden = true
      report.hidden = false
      message.textContent = 'Stop import'
      mark(report, 'Stop import')

      const result = await addFiles(files, reading.signal)
      if (modal.open) summarize(result)
    } catch (error) {
      offered = null
      target.hidden = true
      report.hidden = false
      message.textContent = 'Import failed'
      mark(report, error.message)
    } finally {
      reading = null
      add.disabled = false
    }
  }

  function summarize({ entries, added, errors }) {
    if (added) sounds.refresh(sources())
    offered = entries.find((e) => e.device === session.p.device) || entries[0]
    const summary = [reading.signal.aborted ? 'Stopped' : 'Personal']
    if (added) summary.push(added + ' added')
    if (entries.length > added) summary.push(entries.length - added + ' existing')
    if (errors.length) summary.push(errors.length + ' skipped')
    message.textContent = summary.join(' · ')
    const action = into || offered?.device === session.p.device ? 'Show Personal' : 'Borrow parts'
    mark(report, [offered ? action : 'Dismiss', message.textContent, ...errors].join('\n'))
  }

  function showFiles() {
    if (reading) return reading.abort()
    report.hidden = true
    target.hidden = content.dataset.intent === 'open'
    if (!offered) return
    if (!into && offered.device !== session.p.device)
      tabs.parameter.set(Object.keys(modes).indexOf('parts'))
    sounds.personal(offered.key)
  }

  function update() {
    if (!choice) {
      bar.replaceChildren()
      pane.select(null)
      return
    }

    const { file, side, patch } = choice
    const title = span('library-title', patch.name)
    title.title = patch.name
    bar.replaceChildren(title, gap())
    if (pane.tools) bar.append(pane.tools)
    if (file.other && (!into || choice.entry.rows.every((side) => side.length)))
      bar.append(
        segments('Source side', ['A', 'B'], side ? 'B' : 'A', (_, i) => {
          choice.side = i
          choice.patch = i ? file.other : file.patch
          title.textContent = title.title = choice.patch.name
          pane.select(choice)
          pane.audition?.()
        })
      )
    pane.select(choice)
  }

  function choose(entry, query) {
    if (entry) {
      const hint = suggestedSide(entry, query)
      const same = entry.key === choice?.entry.key
      if (same && (hint == null || hint === choice.side)) {
        if (choice.query !== query) {
          choice.query = query
          pane.suggest?.(query)
        }
        return
      }
      const file = same ? choice.file : entry.open()
      const side = hint ?? (file.second ? 1 : 0)
      choice = { entry, file, side, query, patch: side ? file.other : file.patch }
    } else choice = null
    update()
  }

  function mount(mode) {
    pane?.dispose()
    report.hidden = !reading
    target.hidden = !!reading || mode === 'open'
    const patch = session.p
    target.textContent = mode === 'parts' && session.kit ? session.padData.name : patch.name
    if (into) {
      pane = borrowModule(into, close)
      target.textContent = target.title = pane.destination
    } else if (mode === 'try') {
      pane = trySound(close)
      target.textContent += ' · ' + meterName(patch.seq) + ' · ' + patch.seq.bpm + ' bpm'
    } else if (mode === 'open') pane = openSound(close)
    else pane = borrow(mode === 'pad', close)
    content.dataset.intent = into ? 'module' : mode
    body.replaceChildren(bar, ...pane.body)
    footer.replaceChildren(pane.status, gap(), ...pane.secondary, cancel, pane.accept)
    if (pane.hear) {
      const hear = pane.hear.button
      hear.title += ' · Space + ↑ ↓ in the list'
      hear.setAttribute('aria-keyshortcuts', 'Space')
    }
    const previous = choice
    sounds.show(into || mode === 'parts' ? null : patch.device)
    if (choice === previous) update()
  }

  modal.addEventListener('close', close, { once: true })
  modal.onkeydown = (e) => {
    if (e.defaultPrevented || e.isComposing || !pane) return
    if (e.key === '/' && e.target.tagName !== 'INPUT') sounds.search()
    else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) pane.accept.click()
    else if (
      e.key === 'ArrowLeft' &&
      e.target.closest('.library-content :is(.library-list,.library-jump)')
    )
      sounds.focus()
    else if (pane.hear && e.target.closest('[data-sound], .library-content .library-list'))
      return pane.hear.hold(e)
    else if (e.key === ' ' && pane.toggle && sounds.results.contains(e.target)) pane.toggle()
    else return
    e.preventDefault()
  }
  mount(initial)
  if (matchMedia('(pointer: coarse)').matches) sounds.focus()
  else sounds.search()
}
