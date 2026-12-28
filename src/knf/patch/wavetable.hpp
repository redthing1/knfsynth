#pragma once

#include "knf/patch/catalog.hpp"

#include <array>
#include <cstdint>
#include <memory>
#include <span>
#include <vector>

namespace knf {

class wavetable {
public:
  class preparation;
  class stream;
  using cycle = std::vector<float>;
  static constexpr unsigned guard = 4;

  struct residual {
    // higher powers decay rapidly. only the tail uses scaled 16-bit storage.
    static constexpr unsigned keep = 3;
    static constexpr unsigned terms = 8;
    static constexpr float ratio = 1.f / 3;
    std::vector<float> data;
    std::vector<std::int16_t> tail;
    float scale{};
    unsigned stride{};
  };

  using mode = table_mode;

  struct point {
    double at{};
    cycle samples = cycle(limits::cycle_samples);
  };

  struct row {
    double at{};
    std::span<const point> points;
  };

  struct range {
    unsigned first, second;
    double start, end;
  };

  struct interval {
    const float* first;
    const float* second;
    double start, end;
    const residual* correction{};

    double mix(double x) const noexcept {
      return second ? (x - start) / (end - start) : 0;
    }
  };

  struct band {
    unsigned harmonics;
    unsigned length;
    unsigned offset;
  };

  std::span<const band> bands() const noexcept {
    return levels;
  }

  static bool accepts(unsigned samples) noexcept;
  static cycle materialize(const cycle& a, const cycle& b, mode, double t);
  static cycle from_period(
      std::span<const float> samples, unsigned size = limits::cycle_samples
  );

  explicit wavetable(std::span<const point>, const wavetable* previous = nullptr);
  wavetable(std::span<const row>, mode, const wavetable* previous = nullptr);

  mode interpolation() const noexcept {
    return kind;
  }

  unsigned size() const noexcept {
    return unsigned(frames.size());
  }

  unsigned bandwidth() const noexcept {
    return highest;
  }

  unsigned rows() const noexcept {
    return unsigned(paths.size());
  }

  bool matches(std::span<const row>, mode) const noexcept;
  range across(double y) const noexcept;
  interval at(double position, unsigned path = 0) const noexcept;

  double position(unsigned i) const noexcept {
    return frames[i].at;
  }

  double height(unsigned i) const noexcept;

private:
  explicit wavetable(mode m) : kind(m) {}

  struct frame {
    cycle original;
    unsigned highest{};
    std::vector<float> data;

    frame() = default;
    frame(cycle, bool aligned);
  };

  struct key {
    double at;
    std::shared_ptr<const frame> wave;
    std::shared_ptr<const residual> correction;
  };

  struct path {
    double at;
    unsigned start, end;
  };

  mode kind{mode::linear};
  unsigned highest{};
  std::span<const band> levels;
  std::vector<key> frames;
  std::vector<path> paths;
};

// edit-side only. consume a job at a time for incremental loading or call
// complete() on a worker. never publish a partially prepared table.
class wavetable::preparation {

  struct job {
    unsigned index;
    bool connect;
    cycle samples;
  };

  wavetable result;
  std::vector<job> jobs;
  unsigned next{}, units{};

public:
  preparation(std::span<const row>, mode, const wavetable* previous = nullptr);

  bool valid() const noexcept {
    return result.size() != 0;
  }

  bool done() const noexcept {
    return next == jobs.size();
  }

  unsigned cost() const noexcept {
    return done() ? 0 : units * (jobs[next].connect ? 8 : 1);
  }

  void advance();
  wavetable complete() &&;
};

} // namespace knf
