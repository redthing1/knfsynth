#pragma once

#include "knf/patch/wavetable.hpp"

namespace knf::table {

inline constexpr auto resolution = limits::cycle_samples;

struct bin {
  float real, imag;
};

using coefficients = std::array<bin, resolution>;
coefficients spectrum_of(const wavetable::cycle&) noexcept;
void transform(std::span<bin>, bool inverse) noexcept;
unsigned storage_size() noexcept;
void bake(const coefficients&, std::span<float>) noexcept;

// an interpolation arc belongs to the ordered pair of waves, independent of
// the frame positions, playback pitch and all the voices sharing the table.
std::shared_ptr<const wavetable::residual> make_curve(
    const wavetable::cycle& first, const wavetable::cycle& second
);

} // namespace knf::table
