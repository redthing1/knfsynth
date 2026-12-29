export const themes = {
  graphite: 'Graphite',
  plum: 'Deep plum',
  flower: 'Flower Gold',
  light: 'Light',
  'finish-copper': 'Copper',
  'finish-champagne': 'Champagne',
  'finish-camellia': 'Camellia'
}

export function preferences(store, paint, unavailable) {
  let values = new Map()
  let warned = false
  const theme = () =>
    Object.hasOwn(themes, values.get('theme')) ? values.get('theme') : 'graphite'
  function set(name, value) {
    if ((values.get(name) ?? '') === value) return
    if (value) values.set(name, value)
    else values.delete(name)
    if (name === 'theme') paint(theme())
    if (!store.write(name, value) && !warned) {
      warned = true
      unavailable()
    }
  }

  paint(theme())
  store.subscribe((entries) => {
    const before = values.get('theme')
    values = new Map(Object.entries(entries))
    if (before !== values.get('theme')) paint(theme())
  })

  return {
    get theme() {
      return theme()
    },
    set theme(id) {
      if (Object.hasOwn(themes, id)) set('theme', id)
    },
    starred(key) {
      return values.has('star.' + key)
    },
    star(key, on) {
      set('star.' + key, on ? '1' : '')
    }
  }
}
