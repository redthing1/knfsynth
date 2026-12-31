#pragma once
#include "knf/math/fft.hpp"

#include <array>
#include <span>

namespace knf {

class spectrum {
public:
  static constexpr unsigned max_frames = fft::max_size / 2;
  static constexpr unsigned points = 256;
  using trace = std::array<float, points>;

  struct result {
    trace input, output;
    trace input_hz, output_hz;
  };

  static unsigned frames(double rate) noexcept;
  static double frequency(unsigned point) noexcept;

  // one window per trace. levels are peak amplitudes on the same linear scale.
  result measure(
      std::span<const float> input, std::span<const float> output, double rate
  ) noexcept;

  // packed as input, output, then the same pair for the right channel if present.
  result measure(std::span<const float> signals, double rate) noexcept;

private:
  void transform(
      std::span<const float> input, std::span<const float> output, bool second
  ) noexcept;
  result project(unsigned n, double rate) const noexcept;

  std::array<fft::bin, fft::max_size> work;
  std::array<fft::bin, max_frames + 1> energy;
};

} // namespace knf
