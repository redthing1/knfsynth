// Keep identities only. Undo can replace every object behind the same controls.
function position() {
  return { slots: [], scroll: 0 }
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

  arrange(order) {
    const available = new Set([...this.kept, ...order])
    const slots = this.current.slots.filter((id) => available.has(id))

    // New modules follow the path on an untouched desk. Moving a processor
    // alone must never shuffle the controls under the player's hands.
    if (!this.kept.length && slots.length < order.length) {
      const open = new Set(slots)
      const retained = order.filter((id) => open.has(id))
      if (retained.every((id, i) => slots[i] === id)) {
        this.current.slots = order.slice()
        return
      }
    }

    this.current.slots = [...new Set([...slots, ...available])]
  }

  swap(from, to) {
    const { slots } = this.current
    const a = slots.indexOf(from)
    const b = slots.indexOf(to)
    if (a < 0 || b < 0 || a === b) return
    slots[a] = to
    slots[b] = from
  }
}
