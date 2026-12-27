module.exports = function render(
  patch,
  { rate = 48000, frames, keys, velocity = 127, preview, gate = Infinity, pad = '', alt = false }
) {
  const dsp = require('../setup.cjs').engine(rate)
  dsp.message({ type: 'program', patch, restart: true })
  for (const key of keys)
    dsp.message({ type: 'on', key, pad, alt, id: 'key' + key, v: velocity, preview })
  const samples = new Float32Array(frames)
  const a = new Float32Array(128),
    b = new Float32Array(128)
  for (let i = 0; i < samples.length; ) {
    if (i === gate) dsp.message({ type: 'release' })
    const n = Math.min(128, samples.length - i, i < gate ? gate - i : 128)
    dsp.render(n === 128 ? a : a.subarray(0, n), n === 128 ? b : b.subarray(0, n))
    for (let j = 0; j < n; j++) samples[i + j] = (a[j] + b[j]) * 0.5
    i += n
  }
  return samples
}
