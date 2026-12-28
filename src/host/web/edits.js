import { media } from '../../editor/model/material.js'
import { recall } from '../../editor/workspace/recall.js'

function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = request.onblocked = () => reject(Error('Storage unavailable'))
  })
}

// Only the selected edit needs its recordings in memory. Keep the short menu
// and the actual KNF files in the same transaction, including across tabs.
export async function editStore(host) {
  const request = host.indexedDB.open('KNF')
  request.onupgradeneeded = () => {
    request.result.createObjectStore('files')
    request.result.createObjectStore('recent')
  }
  const db = await result(request)
  db.onversionchange = () => db.close()
  return {
    async list() {
      return (await result(db.transaction('recent').objectStore('recent').get('list'))) ?? []
    },
    read(id) {
      return result(db.transaction('files').objectStore('files').get(id))
    },
    write(id, file) {
      const transaction = db.transaction(['files', 'recent'], 'readwrite')
      const files = transaction.objectStore('files')
      const recent = transaction.objectStore('recent')
      const { name, device } = file.sides[file.active]
      files.put(file, id)
      const previous = recent.get('list')
      previous.onsuccess = () => {
        const items = (previous.result ?? []).filter((item) => item.id !== id)
        items.unshift({ id, name, device, time: Date.now() })
        for (const old of items.splice(8)) files.delete(old.id)
        recent.put(items, 'list')
      }
      return new Promise((resolve, reject) => {
        transaction.oncomplete = resolve
        transaction.onabort = reject
      })
    }
  }
}

export function autosave(editor, store, say) {
  const slots = new Map()
  let pending, warned
  const current = () => slots.get(editor.current)
  function failed() {
    if (!warned) say('Could not autosave · Use Save A + B')
    warned = true
  }

  function commit() {
    const { current: slot } = editor
    if (pending === slot || (!slot.s.hasHistory && !current())) return
    if (!store) return failed()
    if (!current()) {
      slots.set(slot, crypto.getRandomValues(new Uint32Array(2)).join('-'))
      editor.documents.navigate()
    }
    pending = slot
    queueMicrotask(() => {
      pending = null
      try {
        const view = recall.capture(slot.s, slot.v, editor.layout)
        store.write(slots.get(slot), media.snapshot(slot.s, view)).catch(failed)
      } catch {
        failed()
      }
    })
  }

  async function restore(id) {
    for (const [slot, key] of slots) {
      if (key === id) return editor.documents.load(slot.key)
    }
    const file = await store.read(id)
    if (!file) throw Error('Edit unavailable')
    editor.documents.create(media.open(file))
    slots.set(editor.current, id)
    editor.documents.navigate()
  }

  async function recent() {
    const items = await store.list()
    const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' })
    return items.map(({ id, name, device, time }) => ({
      name,
      hint: device + ' · ' + date.format(time),
      current: current() === id,
      action: () => restore(id).catch(() => say('Could not open edit'))
    }))
  }

  return { commit, restore, current, recent: store && recent }
}
