import { tableModes } from './catalog.js'

// one linear row can travel as just the frames. editing always sees the grid.
export const gridOf = (cycles) =>
  Array.isArray(cycles) ? { blend: 'linear', rows: [{ at: 0, frames: cycles }] } : cycles

export const frameCount = (cycles) =>
  gridOf(cycles).rows.reduce((count, row) => count + row.frames.length, 0)

const modes = Object.keys(tableModes)
export const blendIndex = (name) => modes.indexOf(name)
