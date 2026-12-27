// file URLs and private browsing can deny storage. a live window still works.
export function browserPreferences(host) {
  const prefix = 'knf.'
  return {
    subscribe(receive) {
      function load() {
        const entries = {}
        try {
          const store = host.localStorage
          for (const key of Object.keys(store)) {
            if (key.startsWith(prefix)) entries[key.slice(prefix.length)] = store.getItem(key)
          }
        } catch {
          return
        }
        receive(entries)
      }
      host.addEventListener('storage', (e) => {
        if (!e.key || e.key.startsWith(prefix)) load()
      })
      load()
    },
    write(key, value) {
      try {
        if (value) host.localStorage.setItem(prefix + key, value)
        else host.localStorage.removeItem(prefix + key)
      } catch {
        return false
      }
      return true
    }
  }
}
