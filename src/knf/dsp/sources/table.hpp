#pragma once

#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/oscillator.hpp"
#include "knf/patch/material.hpp"
#include "knf/patch/table/reconstruction.hpp"

#include <array>
#include <cstddef>
#include <optional>

namespace knf::dsp {

class table_scan {
  struct selection {
    double wide{}, narrow{}, below{}, upper{};
  };

  const wavetable& waves;
  const wavetable::band* band;
  double blend;
  ramp position, height, warp;
  double from{}, to{};
  wavetable::range rows;
  wavetable::interval lower, upper{};
  std::optional<selection> active_group;

  wavetable::interval segment(double x, unsigned row) const noexcept {
    if (waves.interpolation() != table_mode::step) {
      return waves.at(x, row);
    }
    const auto* old = waves.at(from, row).first;
    const auto* next = from == to ? old : waves.at(to, row).first;
    return {old, old == next ? nullptr : next, 0, 1};
  }

  void locate(double x, double y) noexcept {
    rows = waves.rows() == 1 ? wavetable::range{0, 0, 0, 1} : waves.across(y);
    lower = segment(x, rows.first);
    if (rows.first != rows.second) {
      upper = segment(x, rows.second);
    }
  }

  double follow(wavetable::interval& span, unsigned index, double x) noexcept {
    if (x < span.start || x > span.end) {
      span = waves.at(x, index);
    }
    return span.mix(x);
  }

  // use the same interval, polynomial and crossfades for both phases.
  // their windows stay independent up to the final width mix.
  template <bool selected, std::size_t n>
#if defined(NDEBUG) && __has_cpp_attribute(gnu::always_inline)
  // keeping both windows in registers avoids a stack round trip for each row.
  [[gnu::always_inline]]
#endif
  static cycle_windows<n> read(
      const wavetable::interval& span, const std::array<unsigned, n>& offset, double mix
  ) noexcept {
    const auto a = cycle_windows<n>::load(span.first, offset);
    if (!mix) {
      return a;
    }

    const auto b = cycle_windows<n>::load(span.second, offset);
    const auto base = a.mix(b, float(mix));
    if (!span.correction) {
      return base;
    }

    const auto& curve = *span.correction;
    const float x = float(1 - 2 * mix);
    const auto* start = curve.data.data();
    auto value = cycle_windows<n>::load(start, offset);
    if (!curve.tail.empty()) {
      const auto* compressed = curve.tail.data();
      auto upper = cycle_windows<n>::unpack(compressed, offset);
      const float factor = x * wavetable::residual::ratio;
      for (unsigned j = curve.stride; j < curve.tail.size(); j += curve.stride) {
        upper = cycle_windows<n>::unpack(compressed + j, offset).add(upper, factor);
      }
      value = value.add(upper, x * (selected ? curve.group_scale : curve.scale));
    }
    for (unsigned j = curve.stride; j < curve.data.size(); j += curve.stride) {
      value = cycle_windows<n>::load(start + j, offset).add(value, x);
    }
    return base.add(value, 1 - x * x);
  }

  struct point {
    double a, b, y;
    double warp;
  };

  template <bool selected = false, std::size_t n>
  std::array<double, n> sample(
      const wavetable::band& level, std::array<double, n> phase, const point& p
  ) const noexcept {
    std::array<unsigned, n> offset;
    std::array<double, n> location;
    for (unsigned i = 0; i < n; ++i) {
      location[i] = phase[i] * level.length;
      const auto index = unsigned(location[i]);
      const auto wrapped = index < level.length ? index : 0;
      offset[i] = level.offset + wrapped - (wavetable::guard - 1);
    }

    auto samples = read<selected>(lower, offset, p.a);
    if (p.y) {
      samples = samples.mix(read<selected>(upper, offset, p.b), float(p.y));
    }

    std::array<double, n> result;
    for (unsigned i = 0; i < n; ++i) {
      const cycle_kernel kernel(location[i], table::reconstruction);
      result[i] = kernel(samples, i);
    }
    return result;
  }

public:
  table_scan(
      module_view model,
      const render_slice& slice,
      double step,
      member_shift shift,
      table_position& cursor,
      double& bend
  ) noexcept
      : waves(drawing_as<wavetable>(model.drawing)) {
    const auto& m = model.values;
    const auto offset = [&](double value, double spread) {
      return signal::unit((value + shift.lane * spread) * .01);
    };
    const double x = m.seek() + (m.end() - m.seek()) * shift.travel;
    const double y = m.row() + (m.end_row() - m.row()) * shift.travel;
    const double seek = offset(x, m.spread_x());
    const double destination = offset(y, m.spread_y());
    // taper the extra harmonics of phase distortion near the top octave.
    const double headroom = signal::unit((.16 - step) / .12);
    const double amount = m.warp() * .0098 * headroom * headroom;
    const bool fresh = cursor.x < 0;
    if (fresh) {
      cursor.x = offset(m.seek(), m.spread_x());
      cursor.y = offset(m.row(), m.spread_y());
      bend = amount;
    }
    if (waves.interpolation() == table_mode::step) {
      // latch the nearest frames once per control period. fade between
      // their signals at the same phase without widening the step in X.
      if (!slice.elapsed || fresh) {
        cursor.from = cursor.x;
        cursor.x = seek;
      }
      from = cursor.from;
      to = cursor.x;
      const double step_size = 1. / (slice.elapsed + slice.frames + slice.remaining);
      position = {slice.elapsed * step_size, step_size};
    } else {
      position = slice.ramp_to(cursor.x, seek);
      cursor.from = cursor.x;
    }
    height = slice.ramp_to(cursor.y, destination);
    locate(position.start, height.start);
    warp = slice.ramp_to(bend, amount);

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
    band = &levels.back();
    while (band != levels.data() && band->harmonics > harmonics) {
      --band;
    }
    blend = band == levels.data() || band[-1].harmonics >= waves.bandwidth()
                ? 0
                : signal::unit(1 - 5 * (harmonics / band->harmonics - 1));
    // the editor can show the same taper even when warp changes the safe range.
    cursor.pass.upper = band->harmonics;
    cursor.pass.full = blend ? band[-1].harmonics : band->harmonics;
    cursor.pass.gain = float(1 - blend);

    if (shift.group) {
      active_group = group();
    }
  }

  struct outputs {
    double full, selected;
  };

  outputs render(unsigned frame, double main, double side = 0, double spread = 0) noexcept {
    const auto where = at(frame);
    if (spread > 0) {
      return play(std::array{main, signal::fraction(side)}, where, spread);
    }
    return play(std::array{main}, where, 0.);
  }

private:
  point at(unsigned i) noexcept {
    double x = signal::unit(position(i));
    if (waves.interpolation() == table_mode::step) {
      x = signal::smoothstep(x);
    }
    const double y = signal::unit(height(i));
    if (y < rows.start || y > rows.end) {
      locate(x, y);
    }
    const double a = follow(lower, rows.first, x);
    const double t = rows.first == rows.second ? 0 : (y - rows.start) / (rows.end - rows.start);
    const double b = t ? follow(upper, rows.second, x) : 0;
    return {a, b, t, warp(i)};
  }

  static double distort(double& phase, double distortion) noexcept {
    double weight = 1;
    if (distortion) {
      // weight by the rate of phase travel so an asymmetric cycle
      // still has zero mean after the bend.
      const auto [sine, cosine] = signal::sine.quadrature(phase);
      weight = 1 + distortion * cosine;
      phase += distortion * sine * (1. / signal::tau);
    }

    return weight;
  }

  selection group() const noexcept {
    const auto selected = waves.storage().group;
    selection result;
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

  template <std::size_t n>
  outputs play(std::array<double, n> phase, const point& where, double spread) const noexcept {
    std::array<double, n> weight;
    for (unsigned i = 0; i < n; ++i) {
      weight[i] = distort(phase[i], where.warp);
    }

    const auto wide = sample(*band, phase, where);
    auto full = wide;
    std::array<double, n> narrow{};
    if (blend) {
      narrow = sample(band[-1], phase, where);
      for (unsigned i = 0; i < n; ++i) {
        full[i] += blend * (narrow[i] - wide[i]);
      }
    }

    const auto combine = [&](const std::array<double, n>& audio) {
      const double main = weight[0] * audio[0];
      if constexpr (n == 1) {
        return main;
      } else {
        return main + spread * .5 * (weight[1] * audio[1] - main);
      }
    };
    if (!active_group) {
      return {combine(full), 0};
    }

    std::array<double, n> detail;
    for (unsigned i = 0; i < n; ++i) {
      detail[i] = active_group->wide * wide[i] + active_group->narrow * narrow[i];
    }
    const auto include = [&](double gain, const wavetable::band& level) {
      if (gain) {
        const auto extra = sample<true>(level, phase, where);
        for (unsigned i = 0; i < n; ++i) {
          detail[i] += gain * extra[i];
        }
      }
    };
    const auto& layout = waves.storage();
    include(active_group->below, layout.below);
    include(active_group->upper, layout.selected);
    return {combine(full), combine(detail)};
  }
};

} // namespace knf::dsp
