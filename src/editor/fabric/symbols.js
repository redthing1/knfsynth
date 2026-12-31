// A small, extendable glyph set. The catalog uses the same symbols as clients.
const paths = {
  star: 'M10 1.8 12.6 7l5.7.8-4.1 4 .9 5.8-5.1-2.7-5.1 2.7.9-5.8-4.1-4L7.4 7Z',
  parallel: 'M1 10h4V5h10v10H5v-5h10m0 0h4',
  polarity: 'M16.4 10a6.4 6.4 0 1 1-12.8 0 6.4 6.4 0 1 1 12.8 0ZM4 18 16 2',
  merge: 'M1 4h4l6 6h8M1 10h10M1 16h4l6-6',
  links: 'M8 12l4-4m-5 1L4 12a3 3 0 1 0 4 4l3-3m2-2 3-3a3 3 0 1 0-4-4L9 7',
  up: 'M5 14l5-8 5 8Z',
  down: 'M5 6l5 8 5-8Z',
  left: 'M13.5 4L5 10l8.5 6Z',
  right: 'M6.5 4l8.5 6-8.5 6Z',
  dots: 'M10 2.2a2 2 0 1 0 .02 0ZM10 8a2 2 0 1 0 .02 0ZM10 13.8a2 2 0 1 0 .02 0Z',
  plus: 'M8.5 3h3v5.5H17v3h-5.5V17h-3v-5.5H3v-3h5.5Z',
  minus: 'M3 8.5h14v3H3Z',
  close: 'M5 3l5 5 5-5 2 2-5 5 5 5-2 2-5-5-5 5-2-2 5-5-5-5Z',
  trash: 'M2.5 5h15M7 5V2h6v3M4.5 5l1 13h9l1-13M8.5 8.5v6m3-6v6',
  folder: 'M2 4h6l2 2h8v1H2Zm0 4h16v9H2Z',
  audio: 'M0 10h3l2-5 3 10L11 3l3 11 2-5h4v2h-3l-3.4 7-2.5-9-2.7 9L5 10l-.7 2H0Z',
  trig: 'M1 16L6 4l4 7h5l4 5Z',
  mod: 'M1 16L6 4l4 7h5l4 5Z',
  wave: 'M0 10q5-14 10 0t10 0Z',
  clock: 'M10 3a7 7 0 1 0 .01 0M10 5v5l4 2',
  key: 'M3 6h14v9H3Zm4 0v6m3-6v6m3-6v6',
  pads: 'M2 3h7v6H2Zm9 0h7v6h-7ZM2 11h7v6H2Zm9 0h7v6h-7Z',
  envelope: 'M1 17L6 3q2 9 5 9h4l4 5Z',
  power: 'M10 2v7M6.2 4.3A7 7 0 1 0 14 4.4',
  undo: 'M9 2 2 8l7 5V9h2c6 0 6 6 0 7H9v2c12 1 12-13 2-13H9Z',
  redo: 'M11 2 18 8l-7 5V9H9c-6 0-6 6 0 7h2v2C-1 19-1 5 9 5h2Z',
  reset: 'M4.9 5.3A7 7 0 1 1 3.6 13M4.8 1v5h5',
  check: 'M2 10l5 5L18 4',
  bypass: 'M1 9h4v2H1Zm4-5h2v12H5Zm3 5h4v2H8Zm5-5h2v12h-2Zm2 5h4v2h-4Z',
  tone: 'M2 7h2v10H2Zm5-4h2v14H7Zm5 8h2v6h-2Zm5-3h2v9h-2Z',
  note: 'M8 3l10-2v11a3.3 3.3 0 1 1-2-2.6V6l-6 1v8a3.3 3.3 0 1 1-2-2.6Z',
  echo: 'M1 4h3v12H1ZM6 6h3v10H6Zm5 3h3v7h-3Zm5 3h3v4h-3Z',
  eq: 'M0 10h4l5-9 5 9h6l-5 9-5-9Z',
  pan: 'M1 4a6 6 0 1 1 0 12V4Zm18 0v12a6 6 0 1 1 0-12Z',
  menu: 'M2 3h16v3H2Zm0 6h16v3H2Zm0 6h16v3H2Z',
  headphones: 'M2 14v-4a8 8 0 1 1 16 0v4M2 11h4v6H3a1 1 0 0 1-1-1zM18 11h-4v6h3a1 1 0 0 0 1-1z',
  pin: 'M6 2h8m-7 1 .5 5L4 12h12l-3.5-4 .5-5M10 12v6',
  spacer: 'M3 3v14M17 3v14M10 4v12M6 7l4-4 4 4',
  stop: 'M4 4H16V16H4Z',
  pause: 'M5 4h3v12H5ZM12 4h3v12h-3Z',
  record: 'M17 10a7 7 0 1 1-14 0a7 7 0 1 1 14 0',
  settings:
    'M2 5h3m4 0h9M2 15h9m4 0h3M9 5a2 2 0 1 1-4 0 2 2 0 1 1 4 0M15 15a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  prev: 'M12 4 6 10l6 6',
  next: 'M8 4l6 6-6 6',
  zoom: 'M14.5 8.5a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-1.6 4.4 4.5 4.5',
  flip: 'M9 3v14M6 5 1 15h5zM13 15h5V5z'
}
const waves = {
  sine: 'M1 6Q5-2 10 6t9 0',
  saw: 'M1 2v8.5L19 1.5V10',
  triangle: 'M1 10L10 1.5l9 8.5',
  skew: 'M1 10L6 2l13 8',
  pwm: 'M1 10V1.5h9v9h9V2M13 1.5v6M16 1.5v4',
  square: 'M1 10V1.5h9v9h9V2',
  pulse: 'M1 10V1.5h6v9h12V2',
  narrow: 'M1 10V1.5h4v9h14V2',
  noise: 'M0 6l1 3 1-7 1 9 1-8 1 7 1-6 1 4 1-7 1 8 1-6 1 8 1-8 1 6 1-7 1 8 1-7 1 5 1-6 1 7 1-4',
  scatter: 'M0 6l3 4 2-7 3 8 2-10 2 9 2-7 3 5 1-4 2 2',
  flat: 'M5 4h10M5 8h10',
  steps: 'M1 10V2h6v8h6V2h6V10',
  ramp: 'M1 10L19 2',
  bend: 'M1 2q1 8 18 8',
  bandpass: 'M1 10C5 10 5 2 10 2S15 10 19 10',
  dip: 'M1 2H4C9 2 8 10 10 10S12 5 15 5L19 8'
}
const outlines = new Set([
  'trash',
  'parallel',
  'polarity',
  'merge',
  'headphones',
  'pin',
  'spacer',
  'settings',
  'prev',
  'next',
  'zoom',
  'flip'
])
const strokes = new Set(['power', 'clock', 'key', 'reset', 'check', 'links'])
const ns = 'http://www.w3.org/2000/svg'
function symbol(name) {
  const path = document.createElementNS(ns, 'path')
  const svg = document.createElementNS(ns, 'svg')
  const shape = Object.hasOwn(waves, name)
  const drawing = shape ? waves[name] : paths[name]
  if (!drawing) throw new TypeError('Unknown KNF glyph ' + name)
  svg.setAttribute('class', 'kf-icon' + (shape ? ' kf-shape' : ''))
  svg.setAttribute('viewBox', shape ? '0 0 20 12' : '0 0 20 20')
  svg.setAttribute('aria-hidden', 'true')
  path.setAttribute('d', drawing)
  if (outlines.has(name)) {
    path.setAttribute('stroke', 'currentColor')
    path.setAttribute('stroke-width', 1.85)
    path.setAttribute('stroke-linecap', 'round')
    path.setAttribute('stroke-linejoin', 'round')
    path.setAttribute('fill', 'none')
  } else if (shape || strokes.has(name)) {
    path.setAttribute('stroke', 'currentColor')
    path.setAttribute('fill', 'none')
    path.setAttribute('stroke-width', ['noise', 'scatter'].includes(name) ? 1 : shape ? 1.5 : 2.35)
    if (name === 'noise') path.setAttribute('stroke-linejoin', 'bevel')
    if (shape) {
      path.setAttribute('stroke-linecap', 'square')
      svg.style.overflow = 'visible'
    }
  } else path.setAttribute('fill', 'currentColor')
  svg.append(path)
  return svg
}

export { symbol }
