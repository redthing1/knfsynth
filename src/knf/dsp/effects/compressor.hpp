#pragma once

#include "knf/dsp/effects/dynamics.hpp"
#include "knf/dsp/effects/stereo.hpp"

namespace knf::dsp {

struct compression_curve {
  double threshold, slope;

  explicit compression_curve(const control_values& m) noexcept
      : threshold(m.threshold()), slope(1 - 1 / m.ratio()) {}

  // Positive attenuation in dB. The handles and the detector use the same knee.
  double reduction(double db) const noexcept {
    return slope * soft_knee(db - threshold);
  }
};

class compressor {
  struct detector : rms_detector {
    double low{};
    double sample(double x, double cut, double average) noexcept;
  };

  detector left, right;
  std::array<double, 8> memory{}, rates{};
  double sample_rate{}, envelope{}, loss{}, mix{-1}, trim{};
  double gain = 1;
  compression_meter meter;

  double adapt(double target, double rate) noexcept;

public:
  static constexpr unsigned detector_outlet = 2;

  void run(
      const control_values&,
      double rate,
      stereo_block,
      const stereo* sidechain = nullptr,
      bool listen = false,
      unsigned offset = 0
  ) noexcept;
  compression_meter take_meter() noexcept;

  double reduction() const noexcept {
    return 1 - gain;
  }
};

} // namespace knf::dsp
