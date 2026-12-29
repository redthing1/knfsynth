import { report } from '../src/host/monitor.js'
import { write } from './output.js'

const tags = Object.entries(report).map(([name, id]) => '  ' + name + ' = ' + id)
write(
  process.argv[2],
  `// generated from the editor meter records
#pragma once

namespace knf::host::report {
enum : unsigned {
${tags.join(',\n')}
};
}
`
)
