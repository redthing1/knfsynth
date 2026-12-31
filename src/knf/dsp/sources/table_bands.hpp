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

    bool same_rows(const selection& other) const noexcept {
      return bool(wide) == bool(other.wide) && bool(narrow) == bool(other.narrow) &&
             bool(below) == bool(other.below) && bool(upper) == bool(other.upper);
    }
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
  double room;
  double last_speed{};
  pass current;
  double last_budget{};
  pass comb_limit{};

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

  static const pass& narrower(const pass& a, const pass& b) noexcept {
    return a.band < b.band || (a.band == b.band && a.blend > b.blend) ? a : b;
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

  pass available(double harmonics) const noexcept {
    const auto [band, blend] = waves.storage().available(harmonics, waves.bandwidth());
    return choose(band, blend);
  }

public:
  const wavetable& waves;
  pass nominal;
  table_warp warp;
  pass moving{};
  table_pull pull{};

  table_bands(module_view model, double step) noexcept
      : waves(drawing_as<wavetable>(model.drawing)) {
    const auto [target, harmonics] = limit_warp(model.values, step);
    warp = target;
    room = std::max(1., harmonics);
    nominal = available(room);
    if (model.values.pull()) {
      prepare_pull(model.values);
    }
  }

  void prepare_pull(const control_values& m) noexcept {
    pull = table_pull::from(m, room);
    moving = at_span(pull);
  }

  pass at_span(table_pull clock) const noexcept {
    // once the moving band contains the entire drawing, a second
    // reconstruction could only differ by the interpolation error.
    const auto part = available(clock.harmonics(room));
    return part.first()->harmonics >= waves.bandwidth() ? nominal : part;
  }

  double highest() const noexcept {
    const double count = std::min(nominal.band->harmonics, waves.bandwidth());
    const double bent =
        !warp.amount ? count : count * (1 + std::abs(warp.amount)) + 3 * std::ceil(warp.bends);
    return moving.band ? std::max(bent, room) : bent;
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

  const pass& for_pull(
      unsigned frame,
      const table_warp::projection& dry,
      const table_warp::projection& moved,
      const pass& portion
  ) noexcept {
    const double weight = std::max({dry.gain, dry.side_gain, moved.gain, moved.side_gain});
    return narrower(active(frame, weight), portion);
  }

  // the second read subtracts delay from phase. a growing delay slows a
  // forward clock, but FM can reverse it and make the two speeds add.
  const pass& for_comb(const pass& live, double lag_speed) noexcept {
    const double rate = .475 / room;
    const double fastest =
        motion ? rate + std::abs(lag_speed) : std::max({rate, rate - lag_speed, lag_speed});
    const double budget = .475 / fastest;
    if (budget >= 1.2 * std::min(waves.bandwidth(), live.band->harmonics)) {
      return live;
    }

    // projected clocks revisit one delay at several phases. the pitch pass
    // can change between reads, so reuse only the limit imposed by the delay.
    if (budget != last_budget) {
      last_budget = budget;
      comb_limit = available(budget);
    }
    return narrower(live, comb_limit);
  }

  // null when the steady pitch bands cover every read in this scan.
  const wavetable::band* sweep(double start) const noexcept {
    const double speed =
        peak * (moving.band ? 2 : 1) * (1 + std::max(std::abs(start), std::abs(warp.amount)));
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
