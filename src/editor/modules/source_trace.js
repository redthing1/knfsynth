function unchanged(node, previous, edited) {
  // drawing strokes change the grid in place.
  if (edited && (node.cycles || node.frames)) return false
  for (const key in node) if (node[key] !== previous[key]) return false
  return true
}

// the next Wasm call owns the samples. keep only the finished drawing.
export function sourceTrace(draw) {
  let last, result
  return (frame, edited) => {
    const { rate, key, duration, scale, tone, inputs } = frame
    if (
      !last ||
      rate !== last.rate ||
      key !== last.key ||
      duration !== last.duration ||
      scale !== last.scale ||
      !unchanged(tone, last.tone, edited) ||
      inputs.length !== last.inputs.length ||
      inputs.some((n, i) => !unchanged(n, last.inputs[i], edited))
    ) {
      result = draw(frame)
      last = frame
    }
    return result
  }
}
