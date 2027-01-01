// Keep identities only. Undo can replace every object behind the same controls.
function position() {
  return { slots: [], cursor: '', visits: [], scroll: 0, field: '' }
}

// Fit new editors into the path only if the existing ones already follow it.
// A manual swap or an open mixer takes precedence over signal order.
function insertInPathOrder(slots, existing, order) {
  const rank = new Map(order.map((id, i) => [id, i]))
  if (slots.some((id) => !rank.has(id))) return
  for (let i = 1; i < existing; i++) {
    if (rank.get(slots[i]) < rank.get(slots[i - 1])) return
  }
  slots.sort((a, b) => rank.get(a) - rank.get(b))
}

export class Desk {
  #contexts = new Map()
  #parts = new Map()
  #key
  #part
  kept = []
  current = position()

  // Pins travel between parts. Each pad, articulation and comparison side
  // remembers its own set. The first position can come from a saved sound.
  enter({ active, pad, scope }, part, focus) {
    const key = [active, pad, scope].join('/')
    if (this.#key !== key) {
      if (this.#key !== undefined) {
        this.#contexts.set(this.#key, { kept: this.kept, parts: this.#parts })
        const next = this.#contexts.get(key)
        this.#contexts.delete(key)
        this.kept = next?.kept ?? []
        this.#parts = next?.parts ?? new Map()
        this.current = position()
      }
      this.#key = key
      this.#part = undefined
    }
    // A pinned reference can have focus without bringing its whole part.
    // Choosing the part itself always enters its own arrangement.
    if (part === this.#part) return
    if (this.#part && this.kept.includes(focus) && this.current.slots.includes(focus)) return
    const first = this.#parts.size === 0
    this.#part = part
    this.current = this.#parts.get(part) ?? (first ? this.current : position())
    this.#parts.set(part, this.current)
  }

  get owner() {
    return this.#part
  }

  pin(id) {
    const index = this.kept.indexOf(id)
    if (index < 0) this.kept.push(id)
    else this.kept.splice(index, 1)
  }

  select(id) {
    if (!this.kept.includes(id)) this.current.cursor = id
  }

  arrange(available, order, focus, capacity) {
    const room = this.current
    const pins = new Set(this.kept)
    const slots = room.slots.filter((id) => available.has(id) || pins.has(id))
    const existing = slots.length
    const add = (id) => {
      if (!slots.includes(id)) slots.push(id)
    }
    this.kept.forEach(add)
    // Reserve a place for a mixer opened directly, outside the default set.
    if (slots.length < capacity && (slots.length || !order.includes(focus))) add(focus)
    for (const id of order) {
      if (slots.length >= capacity) break
      add(id)
    }

    if (existing && slots.length > existing && !pins.size && !room.visits.length)
      insertInPathOrder(slots, existing, order)

    if (!slots.includes(focus)) {
      const index = this.replacement(slots)
      if (index < 0 || slots.length < capacity) add(focus)
      else {
        const from = slots[index]
        slots[index] = focus
        if (room.slots.includes(from))
          room.visits.push({ from, to: focus, field: room.field, scroll: room.scroll })
      }
    }
    room.slots = slots
    if (!slots.includes(room.cursor)) room.cursor = ''
    room.visits = room.visits.filter(
      ({ from, to }) => available.has(from) && available.has(to) && !slots.includes(from)
    )
    this.select(focus)
  }

  replacement(slots = this.current.slots) {
    const index = slots.indexOf(this.current.cursor)
    if (index >= 0 && !this.kept.includes(slots[index])) return index
    return slots.findLastIndex((id) => !this.kept.includes(id))
  }

  swap(from, to) {
    const { slots } = this.current
    const a = slots.indexOf(from)
    const b = slots.indexOf(to)
    if (a < 0 || b < 0 || a === b) return
    slots[a] = to
    slots[b] = from
  }

  get previous() {
    const { visits, slots } = this.current
    return visits.findLast((step) => slots.includes(step.to) && !this.kept.includes(step.to))
  }

  back() {
    const { visits, slots } = this.current
    const step = this.previous
    if (!step) return
    visits.splice(visits.indexOf(step), 1)
    slots[slots.indexOf(step.to)] = step.from
    this.select(step.from)
    return step
  }
}
