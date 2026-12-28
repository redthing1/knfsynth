#pragma once

#include "knf/patch/wavetable.hpp"

namespace knf::table {

struct bin {
  float real, imag;
};

using coefficients = std::vector<bin>;
coefficients spectrum_of(const wavetable::cycle&);
wavetable::cycle synthesize(std::span<const bin> harmonics);
void transform(std::span<bin>, bool inverse) noexcept;
void bake(std::span<const bin>, std::span<float>, const wavetable::layout&) noexcept;

// an interpolation arc belongs to the ordered pair of waves, independent of
// the frame positions, playback pitch and all the voices sharing the table.
std::shared_ptr<const wavetable::residual> make_curve(
    const wavetable::cycle& first, const wavetable::cycle& second, const wavetable::layout&
);

} // namespace knf::table
