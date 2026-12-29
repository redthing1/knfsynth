#pragma once

#include "knf/math/fft.hpp"

#include <vector>

namespace knf::host::plots {

// only the editor that opens the spectrum needs either buffer.
class source_peaks {
  std::vector<float> samples;
  std::vector<fft::bin> work;

public:
  std::span<float> prepare(double rate, double hz);
  const float* measure(double rate);
};

} // namespace knf::host::plots
