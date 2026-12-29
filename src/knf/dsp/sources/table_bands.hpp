#pragma once

#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/oscillator.hpp"
#include "knf/patch/material.hpp"

namespace knf::dsp {

// every scan of the same drawing shares the pitch bands, including the
// selected harmonics at their own position and the two loop returns.
class table_bands {
  struct selection {
    double wide, narrow, below, upper;
  };

public:
  struct pass {
    const wavetable::band* band;
    double blend;
    selection group;

    const wavetable::band* first() const noexcept {
      return blend ? band - 1 : band;
    }
  };

private:
  const phase_motion* motion{};
  double main_rate{}, side_rate{}, onset{}, peak{};
  double last_speed{};
  pass current;

  static selection group(
      table_group selected, const wavetable::band* band, double blend
  ) noexcept {
    selection result{};
    if (!selected.first) {
      return result;
    }

    // the moving cutoff can straddle either edge of the group. keep
    // exactly the same two bandwidths and gains as the complete voice.
    const auto include = [&](unsigned h, double gain, double& direct) {
      if (h > selected.last) {
        result.upper += gain;
      } else if (h >= selected.first) {
        direct = gain;
        if (selected.first > 1) {
          result.below -= gain;
        }
      }
    };
    include(band->harmonics, 1 - blend, result.wide);
    if (blend) {
      include(band[-1].harmonics, blend, result.narrow);
    }
    return result;
  }

  pass choose(const wavetable::band* band, double blend) const noexcept {
    return {band, blend, group(waves.storage().group, band, blend)};
  }

  pass limit(double harmonics) const noexcept {
    auto* band = nominal.band;
    const auto* first = waves.bands().data();
    while (band != first && band[-1].harmonics >= harmonics) {
      --band;
    }
    if (band == first) {
      return choose(band, 0);
    }

    // crossfade the levels bracketing the moving limit. never reopen
    // partials the steady pitch and warp have already removed.
    const double low = band[-1].harmonics;
    const double high = std::min(waves.bandwidth(), band->harmonics);
    const double blend = (high - harmonics) / (high - low);
    return choose(band, band == nominal.band ? std::max(nominal.blend, blend) : blend);
  }

public:
  const wavetable& waves;
  pass nominal;
  double amount;

  table_bands(module_view model, double step) noexcept
      : waves(drawing_as<wavetable>(model.drawing)) {
    const auto& m = model.values;

    // taper the extra harmonics of phase distortion near the top octave.
    const double headroom = signal::unit((.16 - step) / .12);
    amount = m.warp() * .0098 * headroom * headroom;

    // cross into the next narrower band before its predecessor aliases.
    // base this choice on the control target, independent of host block size.
    const double depth = std::abs(amount);
    const double allowed = .475 / std::max(step, .0001);

    // leave room above the last partial for the sidebands introduced by warp.
    const double modulation = allowed * depth / (1 + depth);
    const double sidebands =
        std::min(1., 120 * modulation) + 2.5 * std::sqrt(modulation / (1 + .12 * modulation));
    const double harmonics = (allowed - sidebands) / (1 + depth);
    const auto levels = waves.bands();
    auto* band = &levels.back();
    while (band != levels.data() && band->harmonics > harmonics) {
      --band;
    }
    const double blend = band == levels.data() || band[-1].harmonics >= waves.bandwidth()
                             ? 0
                             : signal::unit(1 - 5 * (harmonics / band->harmonics - 1));

    nominal = choose(band, blend);
  }

  void track(const table_motion& path, double main, double side) noexcept {
    const unsigned maximum = std::min(nominal.band->harmonics, waves.bandwidth());
    if (!path.peak || maximum <= 1) {
      return;
    }
    onset = .5 / maximum;
    peak = side + path.peak;
    main_rate = main;
    side_rate = side;
    motion = path.points.data();
  }

  // null when the steady pitch bands cover every read in this scan.
  const wavetable::band* sweep(double start) const noexcept {
    const double speed = peak * (1 + std::max(std::abs(start), std::abs(amount)));
    return speed > onset ? limit(.5 / speed).first() : nullptr;
  }

  const pass& active(unsigned frame, double weight) noexcept {
    const double shift = motion[frame].shift;

    // include reversals of either clock and warp's local derivative.
    // at zero excursion, even a live warp ramp keeps the nominal pass.
    const double raw = std::max(std::abs(main_rate + shift), std::abs(side_rate + shift));
    const double speed = weight * raw - std::max(0., weight * side_rate - onset);
    if (raw <= side_rate || speed <= onset) {
      return nominal;
    }

    // heads at the same bend reuse the exact weights, including sync probes.
    if (speed != last_speed) {
      last_speed = speed;
      current = limit(.5 / speed);
    }
    return current;
  }
};

} // namespace knf::dsp
