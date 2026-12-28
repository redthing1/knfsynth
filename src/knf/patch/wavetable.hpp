#pragma once

#include "knf/patch/catalog.hpp"

#include <array>
#include <memory>
#include <optional>
#include <span>
#include <vector>

namespace knf {

class wavetable {
public:
  class preparation;
  using cycle = std::array<float, limits::cycle_samples>;
  static constexpr unsigned guard = 4;

  struct residual {
    std::vector<float> data;
    unsigned stride{};
  };

  using mode = table_mode;

  struct point {
    double at{};
    cycle samples;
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

  static std::span<const band> bands() noexcept;
  static cycle materialize(const cycle& a, const cycle& b, mode, double t) noexcept;
  static cycle from_period(std::span<const float> samples) noexcept;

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

    frame(const cycle&, bool aligned);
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
  std::vector<key> frames;
  std::vector<path> paths;
};

// edit-side only. consume a job at a time for incremental loading or call
// complete() on a worker. never publish a partially prepared table.
class wavetable::preparation {
  struct job {
    unsigned index;
    bool connect;
    std::optional<cycle> samples;
  };

  wavetable result;
  std::vector<job> jobs;
  unsigned next{};

public:
  preparation(std::span<const row>, mode, const wavetable* previous = nullptr);

  bool done() const noexcept {
    return next == jobs.size();
  }

  unsigned cost() const noexcept {
    return done() ? 0 : (jobs[next].connect ? 8 : 1);
  }

  void advance();
  wavetable complete() &&;
};

} // namespace knf
