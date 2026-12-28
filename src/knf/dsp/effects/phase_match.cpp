#include "knf/dsp/effects/phase_match.hpp"
#include "knf/dsp/effects/halfband.hpp"

#include <algorithm>
#include <array>

namespace knf::dsp {

struct phase_match::stage {
  std::array<oversampler_4x, 2> sides;
  converter_blend fade;
  bool exchanging{};

  void run(
      bool active, std::span<sample_block* const> audio, unsigned frames, double rate
  ) noexcept {
    if (!active && fade.amount <= 0) {
      fade.amount = 0;
      exchanging = false;
      return;
    }

    // a model exchange starts on the old sample. a power ramp starts
    // one step towards the target, just like the return fader.
    const double step =
        exchanging ? 1 / (filter_exchange_seconds * rate) : signal::switch_step(rate);
    unsigned i = 0;
    for (; i < frames && fade.amount != active; ++i) {
      const double old = fade.amount;
      const double next = fade.approach(active, step);
      const double weight = exchanging ? old : next;
      for (unsigned ch = 0; ch < audio.size(); ++ch) {
        auto& x = (*audio[ch])[i];
        x = float(x + weight * (sides[ch].through(x) - x));
      }
      if (!next) {
        // retire on the last faded sample, independent of host block size.
        *this = {};
        fade.amount = 0;
        return;
      }
    }
    if (fade.amount == active) {
      exchanging = false;
    }

    for (unsigned ch = 0; ch < audio.size(); ++ch) {
      auto& side = sides[ch];
      for (unsigned j = i; j < frames; ++j) {
        auto& sample = (*audio[ch])[j];
        sample = float(side.through(sample));
      }
      side.clear_tiny_values();
    }
  }
};

phase_match::phase_match() = default;
phase_match::~phase_match() = default;
phase_match::phase_match(phase_match&&) noexcept = default;
phase_match& phase_match::operator=(phase_match&&) noexcept = default;

void phase_match::prepare(unsigned depth, unsigned voices) {
  size = depth;
  lines.resize(size * voices);
}

std::span<phase_match::stage> phase_match::line(unsigned slot) noexcept {
  return std::span(lines).subspan(slot * size, size);
}

void phase_match::reset(unsigned slot) noexcept {
  if (!empty()) {
    std::ranges::fill(line(slot), stage{});
  }
}

void phase_match::widen(unsigned slot) noexcept {
  for (auto& item : line(slot)) {
    item.sides[1] = item.sides[0];
  }
}

void phase_match::inherit(unsigned slot, const phase_match& old) noexcept {
  if (empty()) {
    return;
  }
  const auto count = std::min(size, old.size);
  const auto prior = std::span(old.lines).subspan(slot * old.size, count);
  auto path = line(slot);
  std::ranges::copy(prior, path.begin());
  for (auto& extra : path.subspan(count)) {
    extra = {};
    extra.fade.amount = 0;
  }
  for (auto& item : path) {
    if (item.fade.amount == 0 || item.fade.amount == 1) {
      item.exchanging = true;
    }
  }
}

void phase_match::apply(
    unsigned slot,
    unsigned depth,
    std::span<sample_block* const> audio,
    unsigned frames,
    double rate
) noexcept {
  unsigned index = 0;
  for (auto& item : line(slot)) {
    item.run(index++ < depth, audio, frames, rate);
  }
}

} // namespace knf::dsp
