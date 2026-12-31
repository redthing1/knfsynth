function tilt(power, first, slope) {
  return power.map((p, i) => p * 10 ** ((slope * Math.log2((first + i) / first)) / 10))
}

function contrast(power, first, amount) {
  const exponent = 2 ** (amount / 100)
  return power.map((p) => p ** exponent)
}

function blur(power, first, amount) {
  // diffuse energy between neighbours, reflecting at the edges of the band.
  const mix = (amount / 200) ** 2
  for (let pass = 0; pass < 4; pass++) {
    power = power.map((p, i) => p + mix * ((power[i - 1] ?? p) + (power[i + 1] ?? p) - 2 * p))
  }
  return power
}

function thin(power, first, amount) {
  // space the gaps by harmonic number so they stay put across a moving table.
  const attenuation = -6 * (amount / 100) ** 1.5
  return power.map((p, i) => {
    const rank = ((first + i - 1) * 0.61803398875) % 1
    return p * 10 ** (attenuation * rank)
  })
}

export const bandTools = [
  { name: 'Tilt', min: -12, max: 12, unit: 'dB/oct', shape: tilt },
  { name: 'Contrast', min: -100, max: 100, unit: '%', shape: contrast },
  { name: 'Blur', min: 0, max: 100, unit: '%', shape: blur },
  { name: 'Thin', min: 0, max: 100, unit: '%', shape: thin }
]

const sum = (power) => power.reduce((total, p) => total + p, 0)

export function shapeBand(wave, first, last, floor, tool, amount) {
  const changes = new Map()
  if (amount === 0 || first === last) return changes

  // ignore transform noise in empty bins, even under a steep upward tilt.
  const power = Float64Array.from({ length: last - first + 1 }, (_, i) => {
    const level = wave.level(first + i)
    return level > floor ? level * level : 0
  })
  const energy = sum(power)
  if (!energy) return changes

  const target = tool.shape(power, first, amount)
  const scale = energy / sum(target)
  for (let i = 0; i < target.length; i++) {
    if (!power[i] && !target[i]) continue
    const h = first + i
    changes.set(h, { level: Math.sqrt(target[i] * scale), phase: wave.phase(h) })
  }
  return changes
}
