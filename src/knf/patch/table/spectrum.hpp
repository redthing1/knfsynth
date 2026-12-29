#pragma once

#include "knf/math/fft.hpp"
#include "knf/patch/wavetable.hpp"

namespace knf::table {

using coefficients = std::vector<fft::bin>;
coefficients spectrum_of(const wavetable::cycle&);
wavetable::cycle synthesize(std::span<const fft::bin> harmonics);
void bake(std::span<const fft::bin>, std::span<float>, const wavetable::layout&) noexcept;

// an interpolation arc belongs to the ordered pair of waves, independent of
// the frame positions, playback pitch and all the voices sharing the table.
std::shared_ptr<const wavetable::residual> make_curve(
    const wavetable::cycle& first, const wavetable::cycle& second, const wavetable::layout&
);

} // namespace knf::table
