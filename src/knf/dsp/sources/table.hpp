#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/oscillator.hpp"
#include "knf/dsp/sources/table_bands.hpp"
#include "knf/dsp/sources/table_blend.hpp"
#include "knf/dsp/sources/table_windows.hpp"
#include "knf/dsp/sources/table_workspace.hpp"
#include "knf/patch/material.hpp"

#include <array>
#include <bit>
#include <cstddef>
#include <functional>
#include <optional>
#include <span>

namespace knf::dsp {

class table_scan {
  using projection = table_warp::projection;
  enum class lookup { full, split, prepared };

  const wavetable& waves;
  table_bands& pitch;
  const table_output output;
  const wavetable::band* sweep;
  unsigned origin{}, group_origin{};
  ramp position, height, odd;
  comb_motion comb;
  const wavetable::band* first_comb_band{};
  warp_motion warp;
  pull_motion pull;
  double from{}, to{};
  wavetable::range rows;
  wavetable::interval lower, upper{};
  table_workspace::period direct, periods, prefix;
  unsigned narrow_distance{};
  unsigned slot{table_workspace::slots};

  wavetable::interval segment(double x, unsigned row) const noexcept {
    if (waves.interpolation() != table_mode::step) {
      return waves.at(x, row);
    }
    const auto old = waves.at(from, row);
    const auto next = from == to ? old : waves.at(to, row);
    return {
        old.first,
        old.first == next.first ? nullptr : next.first,
        0,
        1,
        nullptr,
        std::max(old.highest, next.highest)
    };
  }

  void locate(double x, double y) noexcept {
    rows = waves.rows() == 1 ? wavetable::range{0, 0, 0, 1} : waves.across(y);
    lower = segment(x, rows.first);
    if (rows.first != rows.second) {
      upper = segment(x, rows.second);
    }
  }

  void follow(wavetable::interval& span, unsigned index, double x) noexcept {
    if (x < span.start || x > span.end) {
      span = waves.at(x, index);
    }
  }

  struct point {
    double a, b, y, odd;
  };

  bool same_interval(unsigned i, bool use_upper = true) const noexcept {
    const double x = position(i), y = height(i);
    if (y < rows.start || y > rows.end || x < lower.start || x > lower.end) {
      return false;
    }
    return rows.first == rows.second ||
           (use_upper ? x >= upper.start && x <= upper.end : y == rows.start);
  }

  point interpolate(double x, double y, double balance) const noexcept {
    const double mix =
        rows.first == rows.second ? 0 : (y - rows.start) / (rows.end - rows.start);
    return {lower.mix(x), mix ? upper.mix(x) : 0, mix, balance};
  }

  template <bool shifted = false>
#if defined(NDEBUG) && defined(__clang__) && __has_cpp_attribute(gnu::always_inline)
  // keep the scan coordinates local to each read.
  [[gnu::always_inline]]
#endif
  point at(unsigned i) noexcept {
    // shifted taps read their own phase instead of a half-turn balance.
    const double balance = shifted ? 0 : odd(i);
    const bool step = waves.interpolation() == table_mode::step;
    if (!step && same_interval(i)) {
      return interpolate(position(i), height(i), balance);
    }

    double x = signal::unit(position(i));
    if (step) {
      x = signal::smoothstep(x);
    }
    const double y = signal::unit(height(i));
    if (y < rows.start || y > rows.end) {
      locate(x, y);
    } else {
      follow(lower, rows.first, x);
      if (rows.first != rows.second && y > rows.start) {
        follow(upper, rows.second, x);
      }
    }
    return interpolate(x, y, balance);
  }

  template <bool selected, std::size_t n>
#if defined(NDEBUG) && __has_cpp_attribute(gnu::always_inline)
  // keep both phase windows in registers until the reconstruction.
  [[gnu::always_inline]]
#endif
  cycle_windows<n> window(std::array<unsigned, n> offset, const point& p) const noexcept {
    if constexpr (n > 2) {
      // a stereo comb needs four windows. finish each pair before
      // loading both spectral rows and their corrections for the next.
      using halves = std::array<std::array<unsigned, n / 2>, 2>;
      const auto [first, second] = std::bit_cast<halves>(offset);
      const std::array parts{window<selected>(first, p), window<selected>(second, p)};
      return std::bit_cast<cycle_windows<n>>(parts);
    } else {
      const table_blend<1> row{{p.a}, {p.b}, {p.y}};
      return row.windows<selected>(lower, upper, offset)[0];
    }
  }

  template <bool selected> unsigned window_start(const wavetable::band& level) const noexcept {
    const unsigned base = selected ? group_origin : origin;
    return level.offset - base - (wavetable::guard - 1);
  }

  template <bool selected, std::size_t n>
#if defined(NDEBUG) && defined(__clang__) && __has_cpp_attribute(gnu::always_inline)
  [[gnu::always_inline]]
#endif
  cycle_windows<n> blend_window(
      const wavetable::band& level,
      unsigned start,
      std::array<unsigned, n> offset,
      const point& p
  ) const noexcept {
    auto samples = window<selected>(offset, p);
    const float balance = float(p.odd);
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

    return samples;
  }

  template <std::size_t n>
  cycle_windows<n> live_range(unsigned frame, std::array<unsigned, n> offset) noexcept {
    const auto& level = waves.storage().selected;
    // the common offsets start at the guard of a single period.
    const auto start = window_start<true>(level);
    for (auto& index : offset) {
      index += start - 1;
    }
    return blend_window<true>(level, start, offset, at(frame));
  }

  template <bool held, bool selected = false, std::size_t n>
#if defined(NDEBUG) && __has_cpp_attribute(gnu::always_inline)
  [[gnu::always_inline]]
#endif
  std::array<double, n> sample(
      const wavetable::band& level,
      std::array<double, n> phase,
      const point& p,
      const float* prepared = nullptr
  ) const noexcept {
    const unsigned start = prepared ? 1 : window_start<selected>(level);
    const table_windows<n> windows(level, phase, start);

    const auto samples =
        held || prepared
            ? cycle_windows<n>::load(prepared ? prepared : direct.data, windows.offset)
            : blend_window<selected>(level, start, windows.offset, p);

    return windows.read(samples);
  }

public:
  // two eight-tap windows per frame at full width.
  using scratch = std::array<float, 2 * quantum * cycle_kernel::size>;

  table_scan(
      const control_values& m,
      const render_slice& slice,
      table_bands& pass,
      member_shift shift,
      table_position& cursor,
      scratch* storage = nullptr,
      table_workspace* workspace = nullptr
  ) noexcept
      : waves(pass.waves), pitch(pass), output(shift.read) {
    const auto offset = [&](double value, double spread) {
      return signal::unit((value + shift.lane * spread) * .01);
    };
    const double x = m.seek() + (m.end() - m.seek()) * shift.travel;
    const double y = m.row() + (m.end_row() - m.row()) * shift.travel;
    const double seek = offset(x, m.spread_x());
    const double destination = offset(y, m.spread_y());
    const bool fresh = cursor.x < 0;
    if (fresh) {
      cursor.x = offset(m.seek(), m.spread_x());
      cursor.y = offset(m.row(), m.spread_y());
      cursor.warp = pitch.warp;
      cursor.pull = pitch.pull;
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
    warp.prepare(slice, cursor.warp, pitch.warp);
    if (cursor.pull.shift || pitch.pull.shift) {
      if (!pitch.moving.band) {
        pitch.prepare_pull(m);
      }
      pull.prepare(slice, cursor.pull, pitch.pull);
    }
    sweep = pitch.sweep(warp.amount.start);
    comb.prepare(slice, cursor.comb, m, fresh);
    odd = comb.shifted() ? ramp{} : comb.mix;

    const auto& [band, blend, group] = pitch.nominal;
    // the editor can show the same taper even when warp changes the safe range.
    cursor.pass.upper = band->harmonics;
    cursor.pass.full = blend ? band[-1].harmonics : band->harmonics;
    cursor.pass.gain = float(1 - blend);

    if (storage && !position.step && !height.step) {
      prepare(*storage, slice.frames, m.width() > 0);
    } else if (storage && workspace && waves.interpolation() == table_mode::spectral) {
      // with no xy spread even members of a single key can share the row.
      const bool spread = m.spread_x() || m.spread_y();
      slot = spread ? shift.slot : 0;
      const unsigned members = spread ? 1 : unsigned(m.unison());
      const table_workspace::request demand{.taps_per_key = members * taps(m.width() > 0)};
      if (output != table_output::all && group.upper && !group.below) {
        periods = share<true>(*workspace, slice.frames, demand);
      }

      // a note at the bandwidth boundary can share the widest period
      // and keep its own narrower read and crossfade.
      const bool whole =
          output == table_output::all || (periods.data && output != table_output::group);
      if (whole && !sweep && band == &waves.bands().back()) {
        direct = share<false>(*workspace, slice.frames, demand);
      }
    }
  }

  // the projected clock visits the nominal pass after all direct reads.
  void nominal() noexcept {
    sweep = nullptr;
  }

  // one plan covers every projected phase when each head has either a
  // fixed drawing or a shared strip for the duration of this slice.
  bool project_rows(table_workspace& workspace, unsigned frames) noexcept {
    if (slot == table_workspace::slots) {
      return !position.step && !height.step;
    }

    const auto& pass = pitch.nominal;
    if (output != table_output::all) {
      // inside a moved group, the lower prefix takes the selected row's
      // place. only the moved head needs the full pitch bands.
      if (pass.group.below && !pass.group.upper) {
        prefix = share<true>(workspace, frames, {.levels = {&waves.storage().below, 1}});
        if (!prefix.data) {
          return false;
        }
        if (output != table_output::group) {
          return prefix_only();
        }
      } else if (!periods.data || output == table_output::group) {
        return periods.data != nullptr;
      }
    }

    if (direct.stride && prepared()) {
      return true;
    }
    const std::span levels{pass.first(), pass.band + 1};
    const auto rows = share<false>(workspace, frames, {.levels = levels});
    if (!rows.data) {
      return false;
    }

    // direct points at the wide period's guard. pitch fades also read
    // the narrower period immediately before it.
    direct = rows;
    narrow_distance = pass.band->offset - pass.first()->offset;
    direct.data += narrow_distance;
    return true;
  }

  // when no other scans or bends are active the period is all we need.
  bool plain(unsigned frame) const noexcept {
    return direct.data && !direct.stride && !warp.amount(frame) && !pull.active() &&
           !comb.shifted() && output == table_output::all;
  }

  double fixed(double phase) const noexcept {
    const auto& pass = pitch.nominal;
    const std::array at{phase};
    const double a = sample<true>(*pass.band, at, {})[0];
    if (!pass.blend) {
      return a;
    }
    const double b = sample<true>(pass.band[-1], at, {})[0];
    return a + pass.blend * (b - a);
  }

  // each reset or projected interval revisits one frame at many phases.
  // use the shared rows until the projected clock passes the end of the slice.
  void hold(scratch& samples, unsigned frame, unsigned reads, bool stereo) noexcept {
    direct.expire(frame);
    periods.expire(frame);
    prefix.expire(frame);
    const bool shared = (direct.stride && prepared()) ||
                        (periods.data && !sweep && isolated(pitch.nominal)) ||
                        (prefix.data && prefix_only());
    if ((position.step || height.step) && !shared) {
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

  // stream eligibility depends on the pitch sweep and routing. the rows
  // themselves can change at every frame of lookahead.
  bool can_stream(const companions& heads) const noexcept {
    if (heads.home || heads.group_home || sweep || pull.active()) {
      return false;
    }
    if (const auto* group = heads.group) {
      if (output != table_output::remainder || group->output != table_output::group ||
          group->sweep || group->pull.active() || warp != group->warp) {
        return false;
      }
      if ((comb.shifted() || group->comb.shifted()) && comb != group->comb) {
        return false;
      }
    } else if (output != table_output::all) {
      return false;
    }

    // check the worst delay speed once. a shifted tap can change the
    // crossfade only when both bands and any selected range stay available.
    if (!comb.fastest) {
      return true;
    }
    const auto& base = pitch.nominal;
    const auto& limit = pitch.for_comb(base, -comb.fastest);
    if (limit.band != base.band) {
      return false;
    }
    if (limit.blend == base.blend) {
      return true;
    }
    return base.blend && (!heads.group || base.group.same_rows(limit.group));
  }

  struct stream_plan {
    table_scan& scan;
    table_scan* group;
    table_workspace::period full, original, moved;
    wavetable::band band, selected;
    warp_motion motion;
    const table_warp::coefficients* bends{};
    const double* delays{};

    void prepare(table_workspace* workspace, unsigned frames) noexcept {
      if (!workspace || workspace->members < 2) {
        return;
      }

      if (motion.needs_weights()) {
        bends = workspace->bends.read(motion, frames, [&](unsigned i) {
          return motion(i).weights();
        });
      }
      if (scan.comb.shifted()) {
        delays = workspace->delays.read(scan.comb, frames, [&](unsigned i) {
          return scan.comb.lag(i);
        });
      }
    }

    template <std::size_t n>
#if defined(NDEBUG) && defined(__clang__) && __has_cpp_attribute(gnu::always_inline)
    [[gnu::always_inline]]
#endif
    projection project(unsigned i, double main, double side) const noexcept {
      return motion(i).project<n>(
          main, n == 2 ? signal::fraction(side) : 0., bends ? bends + i : nullptr
      );
    }

    template <std::size_t n, bool shifted>
    auto read_phases(unsigned frame, const projection& p) const noexcept {
      // both taps see the same point. gather their windows together
      // so even a direct read only walks the drawing once.
      constexpr auto count = shifted ? 2 * n : n;
      std::array<double, count> phase;
      std::copy_n(phases<n>(p).begin(), n, phase.begin());
      if constexpr (shifted) {
        const double lag = delays ? delays[frame] : scan.comb.lag(frame);
        const auto delay = delayed_phase<n>(lag, p);
        std::copy_n(phases<n>(delay).begin(), n, phase.begin() + n);
      }
      return phase;
    }

    // each tap keeps its own width mix. comb the two ranges separately,
    // just as we would for two independent scans.
    template <std::size_t n, bool shifted>
    outputs taps(unsigned frame, auto read) const noexcept {
      auto value = read(0);
      if constexpr (shifted) {
        value = scan.comb_mix(frame, value, read(n));
      }
      return value;
    }

    template <std::size_t n, std::size_t count>
    outputs replace(
        unsigned frame,
        const projection& p,
        double spread,
        const std::array<double, count>& whole,
        const std::array<double, count>& before,
        const std::array<double, count>& after
    ) const noexcept {
      auto result = taps<n, (count > n)>(frame, [&](unsigned start) {
        const auto total = mix<n>(p, spread, whole, start);
        const auto removed = mix<n>(p, spread, before, start);
        return outputs{total - removed, mix<n>(p, spread, after, start)};
      });
      result.full += result.selected;
      return result;
    }

    bool clipped_group() const noexcept {
      return group && !selected.length;
    }

    // where the pitch limit cuts into the group, the two scans may need
    // different periods. gather each set once for both clocks and taps.
    template <std::size_t n, bool shifted>
    outputs clipped(unsigned frame, const projection& p, double spread) const noexcept {
      const auto phase = read_phases<n, shifted>(frame, p);
      const auto& pass = scan.pitch.nominal;
      const auto read = [&](table_scan& head) {
        return head.prepared() ? head.gather<lookup::prepared, shifted>(frame, phase, pass)
                               : head.gather<lookup::split, shifted>(frame, phase, pass);
      };

      const auto main = read(scan);
      const auto other = read(*group);
      return replace<n>(frame, p, spread, main.full, main.detail, other.detail);
    }

    bool live_group() const noexcept {
      return group && (!original.data || !moved.data);
    }

    template <std::size_t n, bool live, std::size_t count>
#if defined(NDEBUG) && __has_cpp_attribute(gnu::always_inline)
    // keep the row descriptors in the calling loop.
    [[gnu::always_inline]]
#endif
    outputs combine(
        unsigned frame,
        const projection& p,
        double spread,
        const std::array<double, count>& phase,
        const std::array<double, count>& whole
    ) const noexcept {
      constexpr bool shifted = count > n;

      if (!group) {
        return taps<n, shifted>(frame, [&](unsigned start) {
          return outputs{mix<n>(p, spread, whole, start), 0};
        });
      }

      const table_windows<count> windows(selected, phase);
      // a new note may only need a few windows. gather them at each scan's
      // own position and apply the same fractional delay to both.
      const auto range = [&](table_scan& head, table_workspace::period row) {
        if (live && !row.data) {
          return head.live_range(frame, windows.offset);
        }
        return cycle_windows<count>::load(row.at(frame), windows.offset);
      };
      const auto first = range(scan, original);
      const auto next = range(*group, moved);
      const auto [before, after] = windows.read(first, next);
      return replace<n>(frame, p, spread, whole, before, after);
    }

    template <bool shifted, std::size_t n>
#if defined(NDEBUG) && __has_cpp_attribute(gnu::always_inline)
    [[gnu::always_inline]]
#endif
    std::array<double, n> prepared_read(
        unsigned frame, const std::array<double, n>& phase
    ) const noexcept {
      // a held drawing and a row of the scan use the same band spacing.
      const auto& pass = scan.pitch.nominal;
      const auto* row = full.at(frame);
      if (!pass.blend) {
        return scan.sample<true>(band, phase, {}, row);
      }
      const auto& previous = pass.band[-1];
      const auto* prior = row - (band.offset - previous.offset);
      std::array<double, n> whole, other;
      if (band.length == previous.length) {
        const table_windows<n> windows(band, phase);
        const auto current = cycle_windows<n>::load(row, windows.offset);
        const auto lower = cycle_windows<n>::load(prior, windows.offset);
        const auto pair = windows.read(current, lower);
        whole = pair[0];
        other = pair[1];
      } else {
        whole = scan.sample<true>(band, phase, {}, row);
        other = scan.sample<true>(previous, phase, {}, prior);
      }

      // the moving tap can have a narrower bandwidth than the direct one.
      const auto late = shifted && scan.comb.fastest
                            ? scan.pitch.for_comb(pass, scan.comb.speed(frame)).blend
                            : pass.blend;
      crossfade<shifted>(whole, other, pass.blend, late);
      return whole;
    }

    template <std::size_t n, bool shifted = false>
#if defined(NDEBUG) && defined(__clang__) && __has_cpp_attribute(gnu::always_inline)
    [[gnu::always_inline]]
#endif
    outputs read_rows(unsigned frame, const projection& p, double spread) const noexcept {
      if (clipped_group()) {
        return clipped<n, shifted>(frame, p, spread);
      }
      const auto phase = read_phases<n, shifted>(frame, p);
      const auto whole = full.data ? prepared_read<shifted>(frame, phase)
                                   : scan.primary<shifted>(frame, phase);
      if (live_group()) {
        return combine<n, true>(frame, p, spread, phase, whole);
      }
      return combine<n, false>(frame, p, spread, phase, whole);
    }

    // a direct scan advances the ramps with the phase. between ticks,
    // multiple phases read the same frame of the drawing.
    template <std::size_t n, std::size_t capacity = quantum, class Frame = std::identity>
    void render(
        std::span<const projection> projected, double spread, auto write, Frame frame = {}
    ) const noexcept {
      const auto frames = unsigned(projected.size());

      const auto run = [&]<bool shifted>() {
        constexpr auto count = shifted ? 2 * n : n;
        if (clipped_group()) {
          for (unsigned i = 0; i < frames; ++i) {
            write(i, clipped<n, shifted>(frame(i), projected[i], spread));
          }
          return;
        }

        // keeping the full-band and selected windows in separate loops
        // leaves room for both channels of a comb tap in registers.
        std::array<std::array<double, count>, capacity> phase, whole;
        for (unsigned i = 0; i < frames; ++i) {
          phase[i] = read_phases<n, shifted>(frame(i), projected[i]);
        }

        if (full.data) {
          for (unsigned i = 0; i < frames; ++i) {
            whole[i] = prepared_read<shifted>(frame(i), phase[i]);
          }
        } else if (!scan.pitch.nominal.blend) {
          // no second pitch band, so the drawing only needs one live read.
          for (unsigned i = 0; i < frames; ++i) {
            whole[i] = scan.sample<false>(band, phase[i], scan.at<shifted>(frame(i)));
          }
        } else {
          for (unsigned i = 0; i < frames; ++i) {
            whole[i] = scan.primary<shifted>(frame(i), phase[i]);
          }
        }

        // choose once per slice, outside the prepared tap loop.
        const auto finish = [&]<bool live>() {
          for (unsigned i = 0; i < frames; ++i) {
            write(i, combine<n, live>(frame(i), projected[i], spread, phase[i], whole[i]));
          }
        };

        if (live_group()) {
          finish.template operator()<true>();
        } else {
          finish.template operator()<false>();
        }
      };

      if (scan.comb.shifted()) {
        run.template operator()<true>();
      } else {
        run.template operator()<false>();
      }
    }

    template <std::size_t n>
#if defined(NDEBUG) && defined(__clang__) && __has_cpp_attribute(gnu::always_inline)
    [[gnu::always_inline]]
#endif
    outputs read(unsigned frame, const projection& p, double spread) const noexcept {
      if (scan.comb.shifted()) {
        return read_rows<n, true>(frame, p, spread);
      }
      return read_rows<n>(frame, p, spread);
    }

    outputs sample(unsigned frame, double main, double side, double spread) const noexcept {
      if (spread > 0) {
        return read<2>(frame, project<2>(frame, main, side), spread);
      }
      return read<1>(frame, project<1>(frame, main, side), 0.);
    }
  };

  stream_plan plan(table_scan* group) noexcept {
    // only a complete group has a single masked period in each scan.
    const auto& pass = pitch.nominal;
    const bool complete = group && pass.group.upper == 1 && group->isolated(pass);
    auto full = prepared() ? direct : table_workspace::period{};
    const auto& band = *pitch.nominal.band;
    // shared rows start at their guard. locate it once in a held drawing too.
    if (full.data && !full.stride) {
      full.data += band.offset - origin - wavetable::guard;
    }
    return {
        *this,
        group,
        full,
        complete ? detail() : table_workspace::period{},
        complete ? group->detail() : table_workspace::period{},
        band,
        complete ? waves.storage().selected : wavetable::band{},
        warp
    };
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
        start[i] = table_comb::combine(a, b, amount);
        start[i + half] = table_comb::combine(b, a, amount);
      }
    }

    constexpr auto guard = wavetable::guard;
    std::copy_n(start + length - guard, guard, start - guard);
    std::copy_n(start, guard, start + length);
  }

  template <bool selected, unsigned count>
  void write_rows(
      float* data,
      const wavetable::band& level,
      unsigned width,
      unsigned frame,
      const point& first
  ) noexcept {
    table_blend<count> batch;
    for (unsigned i = 0; i < count; ++i) {
      const auto p = i ? interpolate(position(frame + i), height(frame + i), 0) : first;
      batch.lower[i] = p.a;
      batch.upper[i] = p.b;
      batch.across[i] = p.y;
    }

    for (unsigned j = 0; j < level.length; j += cycle_kernel::size) {
      const auto windows =
          batch.template windows<selected>(lower, upper, std::array{level.offset + j});
      for (unsigned i = 0; i < count; ++i) {
        windows[i].store(data + width * i + j);
      }
    }
  }

  template <bool selected>
  void write_periods(
      float* data, const wavetable::band& level, unsigned width, unsigned frames
  ) noexcept {
    constexpr unsigned batch = 4;
    for (unsigned frame = 0; frame < frames;) {
      const auto p = at(frame);
      auto* start = data + width * frame + wavetable::guard;

      // inside one interval the endpoints bound the whole ramp. at a seam
      // walk one point and let the cursor select the new pair of rows.
      const auto end = frame + batch - 1;
      const bool together = end < frames && same_interval(end, p.y != 0);
      if (together) {
        write_rows<selected, batch>(start, level, width, frame, p);
      } else {
        materialize<selected>({start, level.length}, level.offset, p);
      }

      const unsigned count = together ? batch : 1;
      for (unsigned i = 0; i < count; ++i) {
        finish_cycle(start + width * i, level.length, float(odd(frame + i)));
      }
      frame += count;
    }
  }

  unsigned taps(bool stereo) const noexcept {
    // a shifted comb still reads two windows even when the row itself is dry.
    const bool twice = comb.mix.start || comb.mix.step;
    return cycle_kernel::size * (stereo ? 2 : 1) * (twice ? 2 : 1);
  }

  template <bool selected>
  table_workspace::period share(
      table_workspace& workspace, unsigned frames, table_workspace::request demand
  ) const noexcept {
    const table_workspace::motion path{
        position.start, position.step, height.start, height.step, odd.start, odd.step, frames
    };
    const auto prepare = [&](float* data, const wavetable::band& level, unsigned width) {
      // walking a copy leaves the main bands at the beginning of their ramp.
      auto cursor = *this;
      cursor.write_periods<selected>(data, level, width, frames);
    };
    return workspace.read<selected>(waves, output, slot, path, demand, prepare);
  }

  // with fixed x and y, overlapping reads repeat exactly the same blends.
  // build the active periods once if that costs fewer taps than direct playback.
  void prepare(
      scratch& samples, unsigned frames, bool stereo, std::optional<unsigned> held = {}
  ) noexcept {
    direct = {};
    narrow_distance = origin = group_origin = 0;

    const auto p = at(held.value_or(0));
    const bool balance_moves = !held && odd.step;
    if (!p.a && !p.y && !p.odd && !balance_moves) {
      direct = {lower.first};
      return;
    }

    const auto& pass = pitch.nominal;

    // include every period a pitch sweep may reach, even during sync probes.
    const auto* band = pass.band;
    const auto* lowest = sweep ? sweep : pass.first();
    if (pull.active()) {
      const auto narrowest = pull.radius.step > 0 ? pitch.at_span(pull(0)) : pitch.moving;
      lowest = std::min(lowest, narrowest.first());
    }
    if (comb.fastest) {
      // every held point in the slice has the same worst-case delay speed.
      if (!first_comb_band) {
        first_comb_band = pitch.for_comb(pass, -comb.fastest).first();
      }
      lowest = std::min(lowest, first_comb_band);
    }
    const bool varies = lowest != pass.first();
    const bool group_only = !varies && isolated(pass);
    const unsigned first = lowest->offset - wavetable::guard;
    const unsigned count =
        group_only ? 0 : band->offset + band->length + wavetable::guard - first;
    const auto& layout = waves.storage();
    const bool split = output != table_output::all;
    const bool below = split && (pass.group.below || (varies && layout.below.length));
    const bool above = split && pass.group.upper && !periods.data;
    const auto length = [](const wavetable::band& level) {
      return level.length + 2 * wavetable::guard;
    };
    const unsigned extra =
        (below ? length(layout.below) : 0) + (above ? length(layout.selected) : 0);
    const unsigned levels = (group_only ? 0 : lowest != band ? 2 : 1) + below + above;
    const unsigned reads = frames * taps(stereo) * levels;
    if (count + extra > samples.size() || count + extra >= reads) {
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
      const auto highest = bandwidth();
      rows = {0, 0, 0, 1};
      lower = {samples.data(), nullptr, 0, 1, nullptr, highest};
      return;
    }

    if (p.odd) {
      const auto fold = [&](const wavetable::band& level, unsigned base) {
        finish_cycle(samples.data() + (level.offset - base), level.length, float(p.odd));
      };
      if (count) {
        for (auto* level = lowest; level <= band; ++level) {
          fold(*level, origin);
        }
      }
      if (below) {
        fold(layout.below, group_origin);
      }
      if (above) {
        fold(layout.selected, group_origin);
      }
    }
    direct = {samples.data()};
  }

  unsigned bandwidth() const noexcept {
    return rows.first == rows.second ? lower.highest : std::max(lower.highest, upper.highest);
  }

  bool isolated(const table_bands::pass& pass) const noexcept {
    return output == table_output::group && !pass.group.wide && !pass.group.narrow;
  }

  bool prefix_only() const noexcept {
    const auto& pass = pitch.nominal;
    return output == table_output::remainder && pass.group.wide &&
           (!pass.blend || pass.group.narrow);
  }

  bool prepared() const noexcept {
    return direct.data && (!direct.stride || narrow_distance || !pitch.nominal.blend);
  }

  template <std::size_t n> static std::array<double, n> phases(const projection& p) noexcept {
    if constexpr (n == 2) {
      return {p.main, p.side};
    } else {
      return {p.main};
    }
  }

  template <std::size_t n, std::size_t count>
  static double mix(
      const projection& p,
      double spread,
      const std::array<double, count>& audio,
      unsigned start = 0
  ) noexcept {
    const double main = p.gain * audio[start];
    if constexpr (n == 1) {
      return main;
    } else {
      return main + spread * .5 * (p.side_gain * audio[start + 1] - main);
    }
  }

  bool single_period() const noexcept {
    return direct.data && !sweep && !pitch.nominal.blend;
  }

  // a shared row holds one period. a held drawing carries its own
  // selected period after the main bands, including the leading guard.
  table_workspace::period detail() const noexcept {
    if (periods.data || !direct.data || direct.stride) {
      return periods;
    }
    const auto start = waves.storage().selected.offset - wavetable::guard;
    return {direct.data + (start - group_origin)};
  }

  template <std::size_t n>
  static projection delayed_phase(double lag, const projection& p) noexcept {
    // displace the read after projecting the clock. both copies hear the
    // same drawing, group, warp and pull, even across a loop boundary.
    auto moved = p;
    moved.main = signal::fraction(p.main - lag);
    if constexpr (n == 2) {
      moved.side = signal::fraction(p.side - lag);
    }
    return moved;
  }

  outputs comb_mix(unsigned frame, outputs a, outputs b) const noexcept {
    const double amount = comb.mix(frame);
    return {
        table_comb::combine(a.full, b.full, amount),
        table_comb::combine(a.selected, b.selected, amount)
    };
  }

  template <std::size_t n>
  outputs read_at(
      unsigned frame,
      const projection& p,
      double spread,
      const table_bands::pass* limited = nullptr
  ) noexcept {
    const auto a = read_phase<n>(frame, p, spread, limited);
    if (!comb.shifted()) {
      return a;
    }

    if (comb.fastest) {
      const auto& base = limited ? *limited
                         : sweep ? pitch.active(frame, std::max(p.gain, p.side_gain))
                                 : pitch.nominal;
      const auto& safe = pitch.for_comb(base, comb.speed(frame));
      if (safe.band != base.band || safe.blend != base.blend) {
        limited = &safe;
      }
    }
    const auto b = read_phase<n>(frame, delayed_phase<n>(comb.lag(frame), p), spread, limited);
    return comb_mix(frame, a, b);
  }

  template <std::size_t n>
  outputs read_phase(
      unsigned frame, const projection& p, double spread, const table_bands::pass* limited
  ) noexcept {
    if (!limited && output == table_output::all && single_period()) {
      return plan(nullptr).read_rows<n>(frame, p, spread);
    }
    // a cached single row has no narrower bands. a fixed scan includes them all.
    if (prepared() && !(limited && direct.stride)) {
      return evaluate<n, lookup::prepared>(frame, p, spread, limited);
    }
    if (output != table_output::all) {
      return evaluate<n, lookup::split>(frame, p, spread, limited);
    }
    return evaluate<n, lookup::full>(frame, p, spread, limited);
  }

  template <std::size_t n>
  outputs read_pulled(
      unsigned frame,
      double first,
      double second,
      double spread,
      const table_warp& shape,
      const projection& dry,
      table_pull clock
  ) noexcept {
    const auto a = clock.read(first);
    const auto b = n == 2 ? clock.read(second) : table_pull::reading{0, 1};
    if (a.phase == first && b.phase == second) {
      return read_at<n>(frame, dry, spread);
    }

    auto moved = shape.project<n>(a.phase, b.phase);
    moved.gain *= a.speed;
    moved.side_gain *= b.speed;
    // a span change moves the band edge on the same ramp as the clock.
    const auto& band = pull.radius.step ? pitch.at_span(clock) : pitch.moving;
    if (band.band == pitch.nominal.band && band.blend == pitch.nominal.blend) {
      return read_at<n>(frame, moved, spread);
    }

    // a bright drawing elsewhere in the grid needn't force two reads
    // when every partial under the current cursor can move.
    if (position.step || height.step) {
      at(frame);
    }
    if (!sweep && band.first()->harmonics >= bandwidth()) {
      return read_at<n>(frame, moved, spread);
    }

    // move only the partials with room to bend. subtract their original
    // contribution so the treble outside that band is never filtered out.
    const auto& pass = sweep ? pitch.for_pull(frame, dry, moved, band) : band;
    const auto after = read_at<n>(frame, moved, spread, &pass);
    const auto before = read_at<n>(frame, dry, spread, &pass);
    const auto original = read_at<n>(frame, dry, spread);
    return {
        original.full + (after.full - before.full),
        original.selected + (after.selected - before.selected)
    };
  }

  template <std::size_t n>
  readings play(
      const companions& heads, unsigned frame, double first, double second, double spread
  ) noexcept {
    const auto read = [&](table_scan& scan, const table_warp& bend, const projection& p) {
      if (scan.pull.active()) {
        return scan.read_pulled<n>(frame, first, second, spread, bend, p, scan.pull(frame));
      }
      return scan.read_at<n>(frame, p, spread);
    };

    const auto shape = warp(frame);
    const auto time = shape.project<n>(first, second);
    auto* group = heads.group;

    readings result;
    result.main = read(*this, shape, time);
    if (group) {
      // a fresh path can start on its own warp ramp under a held key.
      const auto offset = group->warp(frame);
      const auto moved = shape == offset ? time : offset.project<n>(first, second);
      result.moved = read(*group, offset, moved).selected;
    }

    if (auto* start = heads.home ? heads.home : heads.group_home) {
      // both return positions are fresh. warp may still be moving on the way out.
      const auto depth = start->warp(0);
      const auto initial = shape == depth ? time : depth.project<n>(first, second);
      if (heads.home) {
        result.home = read(*heads.home, depth, initial);
      }
      if (heads.group_home) {
        result.group_home = read(*heads.group_home, depth, initial).selected;
      }
    }
    return result;
  }

  template <std::size_t n> struct band_samples {
    std::array<double, n> full, detail;
  };

  template <bool shifted, std::size_t n>
  static void crossfade(
      std::array<double, n>& wide,
      const std::array<double, n>& narrow,
      double blend,
      double late
  ) noexcept {
    for (unsigned i = 0; i < n; ++i) {
      const auto weight = shifted && i >= n / 2 ? late : blend;
      wide[i] += weight * (narrow[i] - wide[i]);
    }
  }

  template <lookup mode, bool shifted = false, std::size_t n>
  // keep the channel sums in the reader for the width mix or paired taps.
#if defined(NDEBUG) && defined(__clang__) && __has_cpp_attribute(gnu::always_inline)
  [[gnu::always_inline]]
#endif
  band_samples<n> gather(
      unsigned frame,
      const std::array<double, n>& phase,
      const table_bands::pass& pass,
      bool limited = false
  ) noexcept {
    constexpr bool held = mode == lookup::prepared;
    const auto& [band, blend, group] = pass;
    const bool selection_only = mode != lookup::full && isolated(pass);
    if (selection_only && !group.upper) {
      return {};
    }

    const auto* ready = !limited && direct.stride ? direct.at(frame) : nullptr;
    const auto* row = mode != lookup::full && periods.data ? periods.at(frame) : nullptr;
    const auto* low = prefix.data ? prefix.at(frame) : nullptr;
    const bool cached =
        held || (ready && !blend) || (row && selection_only) || (low && prefix_only());
    const auto where = cached ? point{} : at<shifted>(frame);

    std::array<double, n> full{}, detail{};
    // a moving comb can change the weight of every row on the delayed tap.
    // can_stream has already checked that both taps use the same periods.
    const auto& delayed =
        shifted && comb.fastest && blend ? pitch.for_comb(pass, comb.speed(frame)) : pass;
    const auto include = [&](const auto& extra, double gain, double late) {
      for (unsigned i = 0; i < n; ++i) {
        detail[i] += (shifted && i >= n / 2 ? late : gain) * extra[i];
      }
    };

    if (!selection_only) {
      // a fully detached group replaces the original at its own position.
      // each scan can skip periods that cancel when the two recombine.
      const auto needed = [&](double included) {
        if (output == table_output::group) {
          return included != 0;
        }
        return output != table_output::remainder || !included;
      };
      std::array<double, n> wide{}, narrow{};
      if (mode == lookup::full || needed(group.wide)) {
        wide = sample<held>(*band, phase, where, ready);
      }
      full = wide;
      if (blend) {
        if (mode == lookup::full || needed(group.narrow)) {
          const auto* prior = ready && narrow_distance ? ready - narrow_distance : nullptr;
          narrow = sample<held>(band[-1], phase, where, prior);
        }
        crossfade<shifted>(full, narrow, blend, delayed.blend);
      }

      if (mode == lookup::full || (held && output == table_output::all)) {
        return {full, {}};
      }

      for (unsigned i = 0; i < n; ++i) {
        const auto& range = shifted && i >= n / 2 ? delayed.group : group;
        detail[i] = range.wide * wide[i] + range.narrow * narrow[i];
      }
      if (const auto gain = group.below) {
        include(
            sample<held, true>(waves.storage().below, phase, where, low),
            gain,
            delayed.group.below
        );
      }
    }

    if (const auto gain = group.upper) {
      include(
          sample<held, true>(waves.storage().selected, phase, where, row),
          gain,
          delayed.group.upper
      );
    }
    return {full, detail};
  }

  template <bool shifted, std::size_t n>
  std::array<double, n> primary(unsigned frame, const std::array<double, n>& phase) noexcept {
    return gather<lookup::full, shifted>(frame, phase, pitch.nominal).full;
  }

  template <std::size_t n, lookup mode>
  outputs evaluate(
      unsigned frame, projection p, double spread, const table_bands::pass* limited = nullptr
  ) noexcept {
    constexpr bool held = mode == lookup::prepared;
    const auto& pass = limited ? *limited
                       : sweep ? pitch.active(frame, std::max(p.gain, p.side_gain))
                               : pitch.nominal;
    const auto values = gather<mode>(frame, phases<n>(p), pass, limited != nullptr);
    const double total = mix<n>(p, spread, values.full);
    if (mode == lookup::full || (held && output == table_output::all)) {
      return {total, 0};
    }

    const double range = mix<n>(p, spread, values.detail);
    if (output == table_output::remainder) {
      return {total - range, 0};
    }
    return {total, range};
  }
};

} // namespace knf::dsp
