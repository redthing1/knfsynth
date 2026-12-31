#include "knf/dsp/sources/board.hpp"
#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/source.hpp"

#include <algorithm>
#include <cmath>

namespace knf::dsp {

void soundboard::reset() noexcept {
  for (auto& w : wires) {
    w.string.reset();
    w.output.clear(quantum);
  }
  remaining = 0;
  peaks = {};
  wide = awake = false;
}

void soundboard::excite(
    const control_values& m, const stereo& input, double rate, unsigned frames
) noexcept {
  if (awake && (!remaining || !m.on())) {
    reset();
  }
  if (!m.on()) {
    return;
  }

  unsigned attack = 0;
  for (unsigned i = 0; i < frames; ++i) {
    if (input.left[i] != 0 || input.right[i] != 0) {
      attack = i + 1;
      wide |= input.left[i] != input.right[i];
    }
  }
  if (attack) {
    awake = true;
    remaining = attack + unsigned(std::ceil(m.decay() * .0015 * rate));
  } else if (!remaining) {
    return;
  }

  auto tone = defaults(module_kind::string);
  tone[param::decay] = m.decay();
  tone[param::position] = m.position();
  tone[param::damp] = m.damp();
  tone[param::stiffness] = m.stiffness();
  const auto length = std::min(remaining, frames);
  for (unsigned index = 0; index < count; ++index) {
    auto& w = wires[index];
    std::copy_n(input.left.begin(), length, w.output.left.begin());
    if (wide) {
      std::copy_n(input.right.begin(), length, w.output.right.begin());
    }
    w.string.run(
        tone,
        m.root() + index,
        rate,
        std::span(w.output.left).first(length),
        std::span(w.output.right).first(wide ? length : 0)
    );
    if (!wide) {
      std::copy_n(w.output.left.begin(), length, w.output.right.begin());
    }
    float peak = 0;
    for (unsigned i = 0; i < length; ++i) {
      peak = std::max(peak, std::max(std::abs(w.output.left[i]), std::abs(w.output.right[i])));
    }
    peaks[index] = std::max(peaks[index], double(peak));
    if (length < frames) {
      std::fill(w.output.left.begin() + length, w.output.left.begin() + frames, 0);
      std::fill(w.output.right.begin() + length, w.output.right.begin() + frames, 0);
    }
  }
  remaining -= length;
}

double board_voice::render(
    const control_values& m,
    const render_slice& slice,
    const source_input* input,
    source_output& out
) noexcept {
  if (!input || !input->board) {
    std::fill_n(out.audio.begin(), slice.frames, 0);
    return -1;
  }
  auto& board = *input->board;
  const double key = 69 + 12 * std::log2(slice.hz / 440);
  constexpr double high = soundboard::count - 1;
  const double goal = std::clamp(key + m.shift() - m.root(), 0., high);
  if (mic < 0) {
    mic = goal;
  }
  const double step = 1000. / slice.rate;
  for (unsigned i = 0; i < slice.frames; ++i) {
    mic += std::clamp(goal - mic, -step, step);
    const auto left = std::min(unsigned(mic), soundboard::count - 2);
    const auto [b, a] = signal::sine.quadrature(.25 * (mic - left));
    const auto& u = board.wires[left].output;
    const auto& v = board.wires[left + 1].output;
    const auto j = input->offset + i;
    const float l = float(a * u.left[j] + b * v.left[j]);
    const float r = float(a * u.right[j] + b * v.right[j]);
    out.audio[i] = .5f * (l + r);
    out.side[i] = .5f * (l - r);
    out.stereo |= l != r;
  }
  const auto at = std::min(unsigned(mic), soundboard::count - 2);
  const auto [right, left] = signal::sine.quadrature(.25 * (mic - at));
  auto* pickup = board.peaks.data() + soundboard::count;
  pickup[at] = std::max(pickup[at], left);
  pickup[at + 1] = std::max(pickup[at + 1], right);
  return mic / high;
}
} // namespace knf::dsp
