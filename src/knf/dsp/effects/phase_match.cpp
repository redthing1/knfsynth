#include "knf/dsp/effects/phase_match.hpp"

#include <algorithm>
#include <array>

namespace knf::dsp {

struct phase_match::stage {
  std::array<oversampler_4x, 2> sides;
  converter_fade fade;
  bool started{};

  void run(
      bool active, std::span<sample_block* const> audio, unsigned frames, double rate
  ) noexcept {
    if (!fade.begin(active)) {
      return;
    }

    // an unused path can stay silent for a whole chord. once a fade or
    // signal starts, keep advancing the converter through every tail.
    if (!started) {
      const auto silent = [frames](const sample_block* channel) {
        const auto block = std::span(*channel).first(frames);
        return std::ranges::all_of(block, [](float x) { return x == 0; });
      };
      if (fade.amount == active && std::ranges::all_of(audio, silent)) {
        return;
      }
      started = true;
    }

    unsigned i = 0;
    for (; i < frames && fade.amount != active; ++i) {
      const double weight = fade.next(active, rate);
      for (unsigned ch = 0; ch < audio.size(); ++ch) {
        auto& x = (*audio[ch])[i];
        x = float(x + weight * (sides[ch].through(x) - x));
      }
      if (!fade.amount) {
        // retire on the last faded sample, independent of host block size.
        *this = {};
        fade.amount = 0;
        return;
      }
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
    item.fade.inherit();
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
