#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/oscillator.hpp"
#include "knf/dsp/sources/table_workspace.hpp"
#include "knf/patch/material.hpp"
#include "knf/patch/table/reconstruction.hpp"

#include <array>
#include <cstddef>
#include <optional>
#include <span>

namespace knf::dsp {

class table_scan {
  struct selection {
    double wide{}, narrow{}, below{}, upper{};
  };

  const wavetable& waves;
  const wavetable::band* band;
  double blend;
  unsigned origin{}, group_origin{};
  ramp position, height, warp, odd;
  double from{}, to{};
  wavetable::range rows;
  wavetable::interval lower, upper{};
  std::optional<selection> active_group;
  bool selection_only{};
  const float* direct{};
  const float* periods{};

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
  static cycle_windows<n> read(
      const wavetable::interval& span, std::array<unsigned, n> offset, double mix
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
    double a, b, y, odd;
  };

  template <bool selected, std::size_t n>
#if defined(NDEBUG) && __has_cpp_attribute(gnu::always_inline)
  // keep both phase windows in registers until the reconstruction.
  [[gnu::always_inline]]
#endif
  cycle_windows<n> window(std::array<unsigned, n> offset, const point& p) const noexcept {
    auto samples = read<selected>(lower, offset, p.a);
    if (p.y) {
      samples = samples.mix(read<selected>(upper, offset, p.b), float(p.y));
    }
    return samples;
  }

  template <bool held, bool selected = false, std::size_t n>
#if defined(NDEBUG) && defined(__clang__) && __has_cpp_attribute(gnu::always_inline)
  [[gnu::always_inline]]
#endif
  std::array<double, n> sample(
      const wavetable::band& level,
      std::array<double, n> phase,
      const point& p,
      const float* prepared = nullptr
  ) const noexcept {
    const unsigned base = selected ? group_origin : origin;
    // a shared row starts at the guard of its only period.
    const unsigned start = prepared ? 1 : level.offset - base - (wavetable::guard - 1);
    std::array<unsigned, n> offset;
    std::array<double, n> location;
    for (unsigned i = 0; i < n; ++i) {
      location[i] = phase[i] * level.length;
      const auto index = unsigned(location[i]);
      const auto wrapped = index < level.length ? index : 0;
      offset[i] = start + wrapped;
    }

    auto samples = held || prepared ? cycle_windows<n>::load(held ? direct : prepared, offset)
                                    : window<selected>(offset, p);
    const float balance = held || prepared ? 0 : float(p.odd);
    if (balance) {
      // a half turn flips odd harmonics. the half sum keeps evens, the half
      // difference keeps odds. share the fractional delay before phase warp.
      const auto half = level.length / 2;
      for (auto& i : offset) {
        i = i < start + half ? i + half : i - half;
      }
      const auto other = window<selected>(offset, p);
      samples = samples.add(samples, -std::abs(balance)).add(other, -balance);
    }

    std::array<double, n> result;
    for (unsigned i = 0; i < n; ++i) {
      const cycle_kernel kernel(location[i], table::reconstruction);
      result[i] = kernel(samples, i);
    }
    return result;
  }

public:
  // two eight-tap windows per frame at full width.
  using scratch = std::array<float, 2 * quantum * cycle_kernel::size>;

  table_scan(
      module_view model,
      const render_slice& slice,
      double step,
      member_shift shift,
      table_position& cursor,
      scratch* storage = nullptr,
      table_workspace* workspace = nullptr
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
    const double balance = m.odd() * .005;
    const bool fresh = cursor.x < 0;
    if (fresh) {
      cursor.x = offset(m.seek(), m.spread_x());
      cursor.y = offset(m.row(), m.spread_y());
      cursor.warp = amount;
      cursor.odd = balance;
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
    warp = slice.ramp_to(cursor.warp, amount);
    odd = slice.ramp_to(cursor.odd, balance);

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

    if (shift.read != table_output::all) {
      active_group = group();
      selection_only =
          shift.read == table_output::group && !active_group->wide && !active_group->narrow;
    }
    if (storage && !position.step && !height.step) {
      prepare(*storage, slice.frames, m.width() > 0);
    } else if (
        storage && workspace && active_group && active_group->upper && !active_group->below &&
        waves.interpolation() == table_mode::spectral
    ) {
      // without xy spread, members can share periods even as their pitches drift.
      // the workspace still checks the exact path during live edits.
      auto& lanes = shift.read == table_output::group ? workspace->group : workspace->primary;
      const unsigned slot = m.spread_x() || m.spread_y() ? shift.slot : 0;
      share(lanes[slot], slice.frames, m.width() > 0);
    }
  }

  // after playback, each reset revisits one frame at many phases. reuse the
  // scratch period until the next reset. static and shared reads stay ready.
  void hold(scratch& samples, unsigned frame, unsigned reads, bool stereo) noexcept {
    if ((position.step || height.step) && !(periods && selection_only)) {
      prepare(samples, reads, stereo, frame);
    }
  }

  struct outputs {
    double full, selected;
  };

  struct companions {
    table_scan* group{};
    table_scan* home{};
    table_scan* group_home{};
  };

  struct readings {
    outputs main;
    double moved{};
    outputs home{};
    double group_home{};
  };

  readings together(
      const companions& heads, unsigned frame, double main, double side, double spread
  ) noexcept {
    if (spread > 0) {
      return play<2>(heads, frame, main, signal::fraction(side), spread);
    }
    return play<1>(heads, frame, main, 0, 0);
  }

  outputs render(unsigned frame, double main, double side = 0, double spread = 0) noexcept {
    return together({}, frame, main, side, spread).main;
  }

private:
  template <bool selected>
  void materialize(std::span<float> out, unsigned first, const point& p) const noexcept {
    // each band, guards included, consists of whole kernel windows.
    constexpr unsigned width = cycle_kernel::size;
    unsigned i = 0;
    for (; i + 2 * width <= out.size(); i += 2 * width) {
      window<selected>(std::array{first + i, first + i + width}, p).store(out.data() + i);
    }
    if (i < out.size()) {
      window<selected>(std::array{first + i}, p).store(out.data() + i);
    }
  }

  // apply the same half-turn mix as a live window before rebuilding the guards.
  static void finish_cycle(float* start, unsigned length, float amount) noexcept {
    if (amount) {
      const unsigned half = length / 2;
      for (unsigned i = 0; i < half; ++i) {
        const float a = start[i], b = start[i + half];
        start[i] = a - std::abs(amount) * a - amount * b;
        start[i + half] = b - std::abs(amount) * b - amount * a;
      }
    }

    constexpr auto guard = wavetable::guard;
    std::copy_n(start + length - guard, guard, start - guard);
    std::copy_n(start, guard, start + length);
  }

  unsigned taps(bool stereo) const noexcept {
    return cycle_kernel::size * (stereo ? 2 : 1) * (odd.start || odd.step ? 2 : 1);
  }

  void share(table_workspace::lane& lane, unsigned frames, bool stereo) noexcept {
    const auto& level = waves.storage().selected;
    constexpr auto guard = wavetable::guard;
    if (level.length + 2 * guard > table_workspace::width) {
      return;
    }

    const table_workspace::motion path{
        &waves,
        position.start,
        position.step,
        height.start,
        height.step,
        odd.start,
        odd.step,
        frames
    };
    periods = lane.read(path, taps(stereo), level.length, [&](float* data) {
      // walking a copy leaves the main bands at the beginning of their ramp.
      auto cursor = *this;
      for (unsigned i = 0; i < frames; ++i) {
        const auto p = cursor.at(i);
        auto* start = data + guard;
        cursor.materialize<true>({start, level.length}, level.offset, p);
        finish_cycle(start, level.length, float(p.odd));
        data += table_workspace::width;
      }
    });
  }

  // with fixed x and y, overlapping reads repeat exactly the same blends.
  // build the active periods once if that costs fewer taps than direct playback.
  void prepare(
      scratch& samples, unsigned frames, bool stereo, std::optional<unsigned> held = {}
  ) noexcept {
    direct = nullptr;
    origin = group_origin = 0;

    const unsigned first = (blend ? band[-1] : *band).offset - wavetable::guard;
    const unsigned count =
        selection_only ? 0 : band->offset + band->length + wavetable::guard - first;
    const auto& layout = waves.storage();
    const bool below = active_group && active_group->below;
    const bool above = active_group && active_group->upper;
    const auto length = [](const wavetable::band& level) {
      return level.length + 2 * wavetable::guard;
    };
    const unsigned extra =
        (below ? length(layout.below) : 0) + (above ? length(layout.selected) : 0);
    const unsigned levels = (selection_only ? 0 : blend ? 2 : 1) + below + above;
    const unsigned reads = frames * taps(stereo) * levels;
    if (count + extra > samples.size() || count + extra >= reads) {
      return;
    }

    const auto p = at(held.value_or(0));
    const bool balance_moves = !held && odd.step;
    if (!p.a && !p.y && !p.odd && !balance_moves) {
      direct = lower.first;
      return;
    }

    auto data = std::span(samples);
    materialize<false>(data.first(count), first, p);
    if (extra) {
      const unsigned start = (below ? layout.below : layout.selected).offset - wavetable::guard;
      materialize<true>(data.subspan(count, extra), start, p);
      group_origin = start - count;
    }

    origin = first;
    if (balance_moves) {
      // the balance still moves. keep reading both halves of the prepared row.
      rows = {0, 0, 0, 1};
      lower = {samples.data(), nullptr, 0, 1};
      return;
    }

    if (p.odd) {
      const auto fold = [&](const wavetable::band& level, unsigned base) {
        finish_cycle(samples.data() + (level.offset - base), level.length, float(p.odd));
      };
      if (!selection_only) {
        fold(*band, origin);
        if (blend) {
          fold(band[-1], origin);
        }
      }
      if (below) {
        fold(layout.below, group_origin);
      }
      if (above) {
        fold(layout.selected, group_origin);
      }
    }
    direct = samples.data();
  }

#if defined(NDEBUG) && defined(__clang__) && __has_cpp_attribute(gnu::always_inline)
  // keep the scan coordinates local to each read.
  [[gnu::always_inline]]
#endif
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
    return {a, b, t, odd(i)};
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

  struct projection {
    double main, side, gain, side_gain;
  };

  enum class lookup { full, split, prepared };

  template <std::size_t n>
  readings play(
      const companions& heads, unsigned frame, double first, double second, double spread
  ) noexcept {
    const auto project = [&](double depth) {
      double main = first, side = second;
      const double gain = distort(main, depth);
      const double side_gain = n == 2 ? distort(side, depth) : 0;
      return projection{main, side, gain, side_gain};
    };
    const auto read = [&](table_scan& scan, const projection& p) {
      if (scan.direct) {
        return scan.evaluate<n, lookup::prepared>(
            frame, p.main, p.side, p.gain, p.side_gain, spread
        );
      }
      if (scan.active_group) {
        return scan.evaluate<n, lookup::split>(
            frame, p.main, p.side, p.gain, p.side_gain, spread
        );
      }
      return scan.evaluate<n, lookup::full>(frame, p.main, p.side, p.gain, p.side_gain, spread);
    };

    const auto time = project(warp(frame));
    readings result{read(*this, time)};
    if (auto* group = heads.group) {
      // a fresh path can start on its own warp ramp when detached under a held key.
      const auto moved = warp.start == group->warp.start ? time : project(group->warp(frame));
      result.moved = read(*group, moved).selected;
    }

    if (auto* start = heads.home ? heads.home : heads.group_home) {
      // both return positions are fresh. warp may still be moving on the way out.
      const auto depth = start->warp.start;
      const auto initial = warp.start == depth ? time : project(depth);
      if (heads.home) {
        result.home = read(*heads.home, initial);
      }
      if (heads.group_home) {
        result.group_home = read(*heads.group_home, initial).selected;
      }
    }
    return result;
  }

  template <std::size_t n, lookup mode>
  outputs evaluate(
      unsigned frame, double first, double second, double gain, double side_gain, double spread
  ) noexcept {
    constexpr bool held = mode == lookup::prepared;
    const auto* row =
        mode == lookup::split && periods ? periods + frame * table_workspace::width : nullptr;
    const auto where = held || (row && selection_only) ? point{} : at(frame);
    std::array<double, n> phase{first};
    if constexpr (n == 2) {
      phase[1] = second;
    }
    const auto combine = [&](const std::array<double, n>& audio) {
      const double main = gain * audio[0];
      if constexpr (n == 1) {
        return main;
      } else {
        return main + spread * .5 * (side_gain * audio[1] - main);
      }
    };

    std::array<double, n> full{}, detail{};
    const auto include = [&](const auto& extra, double scale) {
      for (unsigned i = 0; i < n; ++i) {
        detail[i] += scale * extra[i];
      }
    };

    // the moved head needs the primary pitch bands only when they cut
    // through the selected group. otherwise its own period is enough.
    if (mode == lookup::full || !selection_only) {
      const auto wide = sample<held>(*band, phase, where);
      full = wide;
      std::array<double, n> narrow{};
      if (blend) {
        narrow = sample<held>(band[-1], phase, where);
        for (unsigned i = 0; i < n; ++i) {
          full[i] += blend * (narrow[i] - wide[i]);
        }
      }

      if (mode == lookup::full || (held && !active_group)) {
        return {combine(full), 0};
      }

      for (unsigned i = 0; i < n; ++i) {
        detail[i] = active_group->wide * wide[i] + active_group->narrow * narrow[i];
      }
      if (const auto gain = active_group->below) {
        include(sample<held, true>(waves.storage().below, phase, where, row), gain);
      }
    }

    if (const auto gain = active_group->upper) {
      include(sample<held, true>(waves.storage().selected, phase, where, row), gain);
    }
    return {combine(full), combine(detail)};
  }
};

} // namespace knf::dsp
