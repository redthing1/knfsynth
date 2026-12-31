// Value, units and gesture boundaries, independent of the renderer.
const clip = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
const round = (x) => Number(x.toPrecision(13))

export function quantity(value, { unit, singular = unit }) {
  return value + (unit ? ' ' + (value === 1 ? singular : unit) : '')
}

export function scaledUnit(unit, factor, origin = 0) {
  return { unit, from: (value) => (value - origin) / factor, to: (value) => origin + value * factor }
}

// A gesture can depend on the current meter or another control. Resolve
// those guides when the gesture begins, keeping fixed arrays ready to use.
function guide(control, key, source, prepare) {
  if (typeof source === 'function')
    Object.defineProperty(control, key, { get: () => prepare(source()) })
  else control[key] = prepare(source)
}

class Parameter {
  #listeners = new Set()
  #current
  #start
  #formatter
  #compact
  #parser
  #center

  constructor({
    name,
    min = 0,
    max = 1,
    step = 0,
    initial = min,
    home = initial,
    log = false,
    centerScale,
    fineEnds = false,
    stops,
    detents,
    unit = '',
    singular,
    alternate,
    notes,
    digits,
    options,
    order,
    format,
    compact,
    parse,
    change,
    settle
  }) {
    if (options) {
      this.options = options.map((o) => (typeof o === 'string' ? { name: o } : o))
      this.order = order ?? options.map((_, i) => i)
      min = 0
      max = options.length - 1
      step = 1
    }
    if (
      !name ||
      !(max > min) ||
      step < 0 ||
      (log && min <= 0) ||
      (fineEnds && (min !== -max || step || centerScale !== undefined)) ||
      ![min, max, step, initial, home].every(Number.isFinite)
    ) {
      throw new RangeError('Invalid control range for ' + name)
    }
    // Linear near zero, logarithmic further out. A depth or time can
    // start at zero or travel through it without a discontinuity.
    if (centerScale !== undefined) {
      const valid = Number.isFinite(centerScale) && centerScale > 0 && (min === 0 || min === -max)
      if (!valid || log || step)
        throw new RangeError('Invalid center scale for ' + name)
      const low = Math.asinh(min / centerScale)
      this.#center = { scale: centerScale, low, extent: Math.asinh(max / centerScale) - low }
    }

    const precision = digits ?? (step && Number.isInteger(step) ? 0 : 2)
    if (!Number.isInteger(precision) || precision < 0 || precision > 100)
      throw new RangeError('Invalid display precision for ' + name)
    Object.assign(this, { name, min, max, step, log, unit, digits: precision, change, settle })
    if (stops)
      guide(this, 'stops', stops, (a) =>
        a.filter((v) => v >= min && v <= max).map((v) => this.clamp(v))
      )
    const neutral = min >= 0 && unit === '×' ? 1 : 0
    guide(this, 'detents', detents ?? (step ? [] : [neutral]), (a) =>
      a.filter((v) => v > min && v < max)
    )
    this.initial = this.clamp(initial)
    this.home = this.clamp(home)
    this.#current = this.initial
    this.fineEnds = fineEnds
    this.alternate = alternate
    this.singular = singular
    this.inputMode = notes || parse || min < 0 ? 'text' : 'decimal'
    this.notes = notes
    this.#formatter = format
    this.#compact = compact
    this.#parser = parse
  }

  clamp(v) {
    if (!Number.isFinite(v)) throw new RangeError(this.name + ' expects a finite value')
    if (v >= this.max) return this.max
    const { min, step } = this
    const snap = step ? min + step * Math.round((v - min) / step) : v
    return clip(round(snap), min, this.max)
  }

  fraction(v = this.value) {
    const { min, max } = this
    const n = clip(v, min, max)
    // give long feedback tails usable travel at both ends of a signed dial.
    if (this.fineEnds) {
      const edge = 0.5 * Math.sqrt(1 - Math.abs(n) / max)
      return n < 0 ? edge : 1 - edge
    }
    if (this.#center) {
      const { scale, low, extent } = this.#center
      return (Math.asinh(n / scale) - low) / extent
    }
    return this.log ? Math.log(n / min) / Math.log(max / min) : (n - min) / (max - min)
  }

  at(fraction) {
    const t = clip(fraction, 0, 1)
    if (this.fineEnds) {
      const edge = 2 * Math.min(t, 1 - t)
      return this.clamp((t < 0.5 ? this.min : this.max) * (1 - edge * edge))
    }
    if (this.#center) {
      const { scale, low, extent } = this.#center
      return this.clamp(scale * Math.sinh(low + t * extent))
    }
    const { min, max } = this
    return this.clamp(this.log ? min * (max / min) ** t : min + (max - min) * t)
  }

  format(v = this.value, fine = false) {
    if (this.#formatter) return this.#formatter(v)
    if (this.options) return this.options[v].name
    const small = !this.step && Math.abs(v) < 1
    let digits = small ? Math.max(this.digits, this.#center ? 3 : 2) : this.digits
    if (fine && !this.step && digits < 100) digits++
    return quantity(Number(v.toFixed(digits)), this)
  }

  // Small fields only. Entry, the readout and assistive text retain precision.
  compact(v = this.value) {
    if (this.#compact) return this.#compact(v)
    if (this.#formatter || this.options || Math.abs(v) < 100) return this.format(v)
    if (this.unit === 'ct') return quantity(Math.round(v), this)
    if (this.unit === 'Hz') return freq(Number(v.toPrecision(3)))
    if (this.unit === 'ms') return ms(Number(v.toPrecision(3)))
    return this.format(v)
  }

  secondary(v = this.value, other = this.alternate?.()) {
    if (!other) return this.notes?.format(v) ?? ''
    return Number(other.to(v).toPrecision(4)) + ' ' + other.unit
  }

  parse(text, other = this.alternate?.()) {
    const result = this.#parser?.(text)
    if (result !== undefined) return result
    if (this.options) {
      const i = this.options.findIndex((o) => o.name === text.trim())
      if (i >= 0) return i
    }
    let raw = text.trim().replace('−', '-').replace(',', '.')
    if (this.notes && /^[a-g]/i.test(raw)) {
      const hz = this.notes.parse(raw)
      return other?.unit === 'Hz' ? other.from(hz) : hz
    }
    if (other?.unit === '×') raw = raw.replace(/x$/i, '×')
    if ((this.unit === 'Hz' || other?.unit === 'Hz') && /khz$/i.test(raw)) {
      const value = raw.slice(0, -3).trim()
      const hz = value ? Number(value) * 1000 : NaN
      return other?.unit === 'Hz' ? other.from(hz) : hz
    }
    if (other && raw.toLowerCase().endsWith(other.unit.toLowerCase())) {
      const value = raw.slice(0, -other.unit.length).trim()
      return value ? other.from(Number(value)) : NaN
    }
    let factor = 1
    if (this.unit === 'st' && /ct$/i.test(raw)) {
      raw = raw.slice(0, -2).trim()
      factor = 0.01
    } else if (this.unit === 'ms' && /[\d.]\s*s$/i.test(raw)) {
      raw = raw.slice(0, -1).trim()
      factor = 1000
    } else if (this.unit && raw.endsWith(this.unit)) raw = raw.slice(0, -this.unit.length).trim()
    else if (this.singular && raw.endsWith(this.singular))
      raw = raw.slice(0, -this.singular.length).trim()
    return raw ? Number(raw) * factor : NaN
  }

  get value() {
    return this.#current
  }
  set value(v) {
    this.set(v)
  }
  get editing() {
    return this.#start !== undefined
  }

  // a view paints immediately. editing and host listeners need only later changes.
  watch(paint) {
    const disconnect = this.onValue(paint)
    paint(this)
    return disconnect
  }

  onValue(fn) {
    this.#listeners.add(fn)
    return () => this.#listeners.delete(fn)
  }

  begin() {
    if (this.editing) return false
    this.#start = this.value
    this.started = performance.now()
    return true
  }

  set(v, external = false) {
    const next = this.clamp(v)
    const before = this.#current
    if (before === next) return
    this.#current = next
    for (const fn of [...this.#listeners]) fn(this, external)
    if (!external && !this.editing) this.change?.(this, before)
  }

  end(cancel = false) {
    if (!this.editing) return
    const before = this.#start
    if (cancel) this.set(before)
    this.#start = undefined
    if (before !== this.value) this.change?.(this, before)
    else this.settle?.(this, cancel)
  }

  nextOption(direction) {
    const at = this.order.indexOf(this.value)
    return this.order[(at + direction + this.order.length) % this.order.length]
  }

  nudge(direction, fine = false) {
    if (this.options) {
      this.set(this.nextOption(direction))
    } else if (this.step) {
      this.set(this.value + direction * this.step)
    } else if (this.stops && !fine) {
      const next = this.neighbour(direction)
      if (next != null) this.set(next)
    } else {
      const next = this.at(this.fraction() + direction * (fine ? 0.001 : 0.01))
      const marks = fine ? [] : this.detents
      const crossed = marks.find((v) => (v - this.value) * direction > 0 && (v - next) * direction <= 0)
      this.set(crossed ?? next)
    }
  }

  // A custom value is an extra stop for this gesture or menu only.
  positions(stops = this.stops) {
    if (stops.includes(this.value)) return stops
    return [...stops, this.value].sort((a, b) => a - b)
  }

  neighbour(direction, stops = this.stops) {
    return direction < 0
      ? stops.findLast((v) => v < this.value)
      : stops.find((v) => v > this.value)
  }

  reset() {
    this.set(this.home)
  }
}

const fmt = (x, n = 1) => Number(x.toFixed(n)).toString().replace('-', '−')
const midi = (k) =>
  ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][((k % 12) + 12) % 12] +
  (Math.floor(k / 12) - 1)
const ms = (x) =>
  Math.abs(x) >= 1000 ? fmt(x / 1000, 2) + ' s' : fmt(x, Math.abs(x) < 10 ? 1 : 0) + ' ms'
function freq(x) {
  const hz = Math.abs(x)
  if (hz >= 1000) return fmt(x / 1000, 2) + ' kHz'
  return fmt(x, hz < 1 ? 3 : hz < 10 ? 2 : hz < 100 ? 1 : 0) + ' Hz'
}

export { Parameter, fmt, ms, freq, midi }
