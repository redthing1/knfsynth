import { audioLinks, labels } from '../../knf/patch/catalog.js'
import { exchangeChoice } from '../model/choices.js'
import { title } from '../model/patch.js'
import { audition, endAudition } from './audition.js'
import { editor, val } from './context.js'
import { say } from './messages.js'

const report = (error) => say(error.message)

export function audibleItem(name, make, accepted) {
  const trial = audition(() => make().hear(), report, 'Hear ' + name)
  return {
    name,
    tool: trial.button,
    action() {
      endAudition()
      try {
        const result = make().commit()
        accepted?.(result)
      } catch (error) {
        report(error)
      }
    }
  }
}

function changes(m, { parked, inputs, output }) {
  const held = parked.map((route) => title(editor.session.p, route))
  const link = (source) =>
    source.name +
    ' · ' +
    audioLinks[val(source, 'link')].short +
    ' → ' +
    editor.session.byId.get(source.to).name
  for (const source of inputs) held.push(link(source))
  if (output) held.push(link(m))
  const count = held.length
  const hint = count ? 'Parks ' + count + (count === 1 ? ' link' : ' links') : ''
  const help = count ? ['Saved with ' + labels[m.kind], ...held].join('\n') : ''
  return { hint, help }
}

export function exchangeItem(m, kind) {
  const choice = exchangeChoice(editor.session, m, kind)
  const item = audibleItem(labels[kind], () => choice)
  const icon = kind === m.kind ? 'check' : m.variants?.[kind] ? 'clock' : ''
  return { ...item, icon, ...changes(m, choice) }
}

export function switchType(m, kind) {
  if (m.kind === kind) return
  const previous = labels[m.kind]
  const choice = exchangeChoice(editor.session, m, kind)
  const { hint } = changes(m, choice)
  choice.commit()
  if (hint) say(hint + ' with ' + previous)
}
