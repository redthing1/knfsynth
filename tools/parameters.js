import { defs, fields, kinds } from '../src/knf/patch/catalog.js'
import { write } from './output.js'

// native labels follow the same port order as the editor. keep them out
// of the synthesis tables that also ship in the audio worklet.
const names = new Map()
function choices(d) {
  let values = d.labels ?? d.options?.map((item) => item.name ?? item)
  if (!values && d.step && d.min === 0 && d.max === 1)
    values = d.format ? [d.format(0), d.format(1)] : ['Off', 'On']
  if (!values) return '{}'
  if ((!d.step && !d.labels) || d.max - d.min !== values.length - 1)
    throw Error('Invalid choices for ' + d.name)
  const text = values.map((value) => JSON.stringify(value)).join(', ')
  if (!names.has(text)) names.set(text, 'choices_' + names.size)
  return names.get(text)
}

const ui = kinds.map((kind) => {
  const rows = fields[kind].map((key) => {
    const d = defs[kind][key]
    if (!d) return '  {}'
    const title = JSON.stringify(d.name)
    const unit = JSON.stringify(d.unit ?? '')
    const decimals = d.digits ?? (d.step ? 0 : 2)
    return `  {${title}, ${unit}, ${choices(d)}, ${decimals}, ${!!d.log}, ${d.centerScale ?? 0}}`
  })
  return `constexpr presentation ${kind}_controls[] = {\n${rows.join(',\n')}\n};`
})

const lists = [...names].map(
  ([values, label]) => `constexpr std::string_view ${label}[] = {${values}};`
)
const index = kinds.map((kind) => '  ' + kind + '_controls')
write(
  process.argv[2],
  `// generated from the patch catalog
${lists.join('\n')}

${ui.join('\n')}

constexpr std::span<const presentation> controls[] = {
${index.join(',\n')}
};
`
)
