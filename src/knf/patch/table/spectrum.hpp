#pragma once

#include "knf/patch/wavetable.hpp"

namespace knf::table {

struct bin {
  float real, imag;
};

using coefficients = std::vector<bin>;
coefficients spectrum_of(const wavetable::cycle&);
wavetable::cycle synthesize(std::span<const bin> harmonics);
std::span<const wavetable::band> bands(unsigned resolution) noexcept;
void transform(std::span<bin>, bool inverse) noexcept;
unsigned storage_size(unsigned resolution) noexcept;
void bake(std::span<const bin>, std::span<float>) noexcept;

// an interpolation arc belongs to the ordered pair of waves, independent of
// the frame positions, playback pitch and all the voices sharing the table.
std::shared_ptr<const wavetable::residual> make_curve(
    const wavetable::cycle& first, const wavetable::cycle& second
);

} // namespace knf::table
