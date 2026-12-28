// The whole instrument lives in one document. Only keep that page, and
// prefer a fresh copy on every visit so a deploy never interrupts a session.
const home = self.registration.scope
const cache = () => caches.open('knf:' + home)

self.addEventListener('install', (event) => {
  event.waitUntil(cache().then((store) => store.add(home)))
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.mode !== 'navigate' || request.method !== 'GET') return
  const url = new URL(request.url)
  url.search = url.hash = ''
  if (url.href !== home && url.href !== home + 'index.html') return

  const page = fetch(request, { cache: 'no-cache' })
  event.waitUntil(
    page
      .then((response) => {
        if (!response.ok) return
        const copy = response.clone()
        return cache().then((store) => store.put(home, copy))
      })
      .catch(() => {})
  )
  event.respondWith(page.catch(async () => (await cache()).match(home)))
})
