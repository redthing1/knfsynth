#pragma once

#include "knf/dsp/sources/slice.hpp"
#include "knf/patch/material.hpp"

#include <array>
#include <cstddef>
#include <span>

namespace knf::dsp {

// measured over the whole recording. reversing a cut reverses the excursion.
struct orbit_window {
  double centre{}, radius{};

  static orbit_window from(const control_values&, std::size_t frames, double rate) noexcept;

  double start() const noexcept {
    return centre - radius;
  }

  double end() const noexcept {
    return centre + radius;
  }

  double direction() const noexcept {
    return radius < 0 ? -1. : 1.;
  }

  bool operator==(const orbit_window&) const = default;
};

double sample_hz(const control_values&, double played_hz) noexcept;
void orbit_cycle(
    std::span<const float>, orbit_window, double hz, double rate, std::span<float>
) noexcept;

class sample_orbit {
public:
  static constexpr unsigned partials = 255;
  using levels = std::array<float, partials>;

  struct spectrum {
    const float* source{};
    orbit_window window;
    node_id file{};
    levels amplitude{};

    void project(const recording&, orbit_window) noexcept;

    bool same_file(const recording& sample) const noexcept {
      // ids are local to a document. compare backing storage across program swaps.
      return file == sample.id && source == sample.audio.data();
    }

    bool matches(const recording& sample, orbit_window cut) const noexcept {
      return same_file(sample) && window == cut;
    }
  };

  struct scan {
    spectrum start, end;
    levels first{}, second{};

    void follow(const recording&, const spectrum&, bool continuing) noexcept;
  };

  void render(
      const recording&,
      orbit_window,
      const control_values&,
      const render_slice&,
      scan& shared,
      std::span<float>
  ) noexcept;

private:
  spectrum current;
  orbit_window target;
  bool pending{};
  double phase{}, step{-1};
  double mean{}, bias{};

  void remove_bias(std::span<float> out, double rate, bool moving) noexcept;
};

} // namespace knf::dsp
