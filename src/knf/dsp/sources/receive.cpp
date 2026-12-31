#include "knf/dsp/sources/receive.hpp"
#include "knf/dsp/signal.hpp"
#include "knf/dsp/sinc.hpp"
#include "knf/dsp/sources/source.hpp"

#include <algorithm>
#include <cmath>

namespace knf::dsp {
void receive_tape::prepare(double rate) {
  // A web player has a fixed sample rate. A portable native program
  // can move to another device, so its owner reserves the maximum.
  const double limit =
      std::isfinite(rate) ? std::clamp(rate, minimum_rate, maximum_rate) : maximum_rate;
  size = unsigned(std::ceil(limit * .5)) + quantum;
  data = std::make_unique_for_overwrite<sample[]>(2 * size);
  reset();
}

void receive_tape::reset() noexcept {
  head = 0;
  held = until = -1;
  captured_length = 0;
}

void receive_tape::hold(
    const source_input& input, const render_slice& slice, const control_values& m
) noexcept {
  const auto begin = head + input.offset;
  // A delayed finger belongs to the chord it joined at key-down. The
  // newest note renders first, before the older readers extend 'until'.
  if (held < 0 || begin - input.key_age > until) {
    held = begin;
    captured_length = unsigned(std::round(m.size() * .001 * slice.rate));
    captured_back = unsigned(std::round(m.wait() * .001 * slice.rate));
    backwards = m.clock() == 2;
  }
  until = std::max(until, begin + slice.frames);
}

void receive_tape::write(const stereo& audio, unsigned frames) noexcept {
  // Copy an old sample only on the way out of the ring. A 24-note chord
  // arriving on one sample has the same write cost as an idle recorder.
  for (unsigned i = 0; i < frames; ++i, ++head) {
    const unsigned slot = unsigned(head % size);
    if (held >= 0 && head >= held && head - held < size && head >= size) {
      data[size + slot] = data[slot];
    }
    data[slot] = {audio.left[i], audio.right[i]};
  }
}

receive_tape::sample receive_tape::read(const stereo& live, std::int64_t frame) const noexcept {
  if (frame < 0 || frame >= held || frame + size < held) {
    return {};
  }
  // An onset delay can put the start of the captured window inside this
  // block. The sender's earlier samples are ready, the ring isn't updated yet.
  if (frame >= head) {
    const auto i = unsigned(frame - head);
    return {live.left[i], live.right[i]};
  }
  const unsigned slot = unsigned(frame % size);
  return data[slot + (frame + size < head ? size : 0)];
}

receive_tape::window receive_tape::cut(double rate) const noexcept {
  return {double(head - held) / rate, captured_back / rate, captured_length / rate};
}

// Keep the first finger's cut in playback order. Catch takes are mono.
unsigned receive_tape::extract(std::span<float> destination) const noexcept {
  if (!captured_length || captured_length > destination.size() || held > head) {
    return 0;
  }
  const auto start = held - captured_back - captured_length;
  static constexpr stereo empty{};
  for (unsigned i = 0; i < captured_length; ++i) {
    const auto x = read(empty, start + i);
    destination[backwards ? captured_length - 1 - i : i] = .5f * (x.l + x.r);
  }
  return captured_length;
}

double receive_voice::render(
    const control_values& m,
    const render_slice& slice,
    const source_input* input,
    source_output& out
) noexcept {
  if (!input || !input->part) {
    std::fill_n(out.audio.begin(), slice.frames, 0.f);
    length = 0;
    return -1;
  }
  const auto& audio = *input->part;
  const auto emit = [&](unsigned i, float l, float r) {
    out.audio[i] = .5f * (l + r);
    out.side[i] = .5f * (l - r);
    out.stereo |= l != r;
  };
  if (m.clock() == 0 || !input->tape) {
    length = 0;
    for (unsigned i = 0; i < slice.frames; ++i) {
      const auto j = input->offset + i;
      emit(i, audio.left[j], audio.right[j]);
    }
    return -1;
  }

  auto& tape = *input->tape;
  tape.hold(*input, slice, m);
  if (!length || captured != tape.held || std::abs(slice.age_ms - expected) > .1) {
    captured = tape.held;
    length = unsigned(std::round(m.size() * .001 * slice.rate));
    const auto back = unsigned(std::round(m.wait() * .001 * slice.rate));
    start = tape.held - length - back;
    reverse = m.clock() == 2;
    position = 0;
  }
  expected = slice.age_ms + slice.frames * 1000. / slice.rate;
  const double ratio = std::pow(slice.hz / signal::hz(m.root()), .01 * m.track());
  const double step = std::clamp(ratio, .25, 4.);
  const double seam = std::min(.004 * slice.rate, .25 * length);
  const double period = length - seam;
  using sample = receive_tape::sample;
  const auto blend = [](sample a, sample b, double t) -> sample {
    return {float(a.l + (b.l - a.l) * t), float(a.r + (b.r - a.r) * t)};
  };
  // Widen the resampling filter when a key plays the tape faster. Never
  // let a neighbouring attack leak across the two edges of this cut.
  const double band = 1. / (1. + 1.3 * std::max(0., step - 1.));
  const double extent = sinc::lobes / band;
  const auto read = [&](double p) -> sample {
    const double at = std::clamp(reverse ? length - 1 - p : p, 0., double(length - 1));
    const int centre = int(at);
    if (band == 1 && at == centre) {
      return tape.read(audio, start + centre);
    }
    const int first = std::max(0, int(std::ceil(at - extent)));
    const int last = std::min(int(length - 1), int(at + extent));
    sample_pair sum{};
    for (int j = first; j <= last; ++j) {
      const double weight = sinc::weight(j - at, band);
      const auto x = tape.read(audio, start + j);
      sum.left += x.l * weight;
      sum.right += x.r * weight;
    }
    return {float(sum.left * band), float(sum.right * band)};
  };
  for (unsigned i = 0; i < slice.frames; ++i) {
    auto value = read(position);
    if (position >= period) {
      const double u = position - period;
      value = blend(value, read(u), signal::smoothstep(u / seam));
    }
    emit(i, value.l, value.r);
    position += step;
    if (position >= length) {
      position -= period;
    }
  }
  // Fingers may have different window lengths and offsets. Report the
  // reader in seconds before the shared anchor, independent of the knobs.
  const double behind = double(tape.held - start) - (reverse ? length - position : position);
  return behind / slice.rate;
}
} // namespace knf::dsp
