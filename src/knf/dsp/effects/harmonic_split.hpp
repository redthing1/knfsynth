#pragma once

#include "knf/dsp/block.hpp"
#include "knf/patch/catalog.hpp"

#include <array>
#include <bit>
#include <complex>
#include <span>

namespace knf::dsp {

struct harmonic_grid {
  static constexpr unsigned count =
      std::bit_width(unsigned(port(module_kind::parallel, "teeth")->maximum));

  double pitch{}, width{};

  harmonic_grid(const control_values&, double key, double rate) noexcept;
  std::complex<double> response(double hz) const noexcept;

private:
  friend class harmonic_split;
  harmonic_grid() = default;
  bool operator==(const harmonic_grid&) const = default;

  double rate{};
  unsigned teeth{};
};

class harmonic_split {
  using buffers = std::span<sample_block* const>;
  using row = std::array<double, harmonic_grid::count>;

  struct channel {
    row v{}, w{};

    void retain(unsigned before, unsigned after) noexcept;
  };

  std::array<channel, 2> sides{};
  harmonic_grid target;
  row levels{};
  double spacing{}, coupling{};
  unsigned active{}, remaining{};

  void advance(double pitch, double h, double step) noexcept;

public:
  void widen() noexcept {
    sides[1] = sides[0];
  }

  void reset() noexcept {
    *this = {};
  }

  void run(const harmonic_grid&, buffers input, buffers output, unsigned frames) noexcept;
};

} // namespace knf::dsp
