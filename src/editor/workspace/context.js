import { recall } from './recall.js'

// one workspace per window. selecting a document also selects its view and undo history.
export function workspaceState() {
  return {
    documents: null,
    current: null,
    get session() {
      return this.current?.s
    },
    get view() {
      return this.current?.v
    },
    host: null,
    audio: null,
    midiInput: null,
    layout: recall.layouts[0],
    playing: false,
    sleeping: false,
    hover: null
  }
}

export const editor = workspaceState()
export const clipboard = { part: null, pad: null, motion: null, response: null }
