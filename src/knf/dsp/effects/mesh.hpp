#pragma once

#include "knf/dsp/effects/comb.hpp"

namespace knf::dsp {

// the four returns invert, so a full wave takes two trips.
using mesh_delay = tuned_delay<module_kind::mesh, comb_line::width, 4, 2>;
template <class T> using mesh_lines = std::array<T, mesh_delay::lines>;

struct mesh_tuning {
  mesh_lines<loop_tuning> lines;
  mesh_lines<double> pickup;
  loop_drive drive;
  double coupling, mix;

  mesh_tuning(const control_values&, double key, double rate) noexcept;
  bool operator==(const mesh_tuning&) const = default;
};

class mesh_filter {
  mesh_tuning current;
  mesh_lines<comb_path> paths;
  double direct, cross;

  void rotate() noexcept;

  template <class T> mesh_lines<T> scatter(const mesh_lines<T>& v) const noexcept {
    const auto& [a, b, c, d] = v;
    return {
        direct * a - cross * (b + c + d),
        direct * b + cross * (a - c + d),
        direct * c + cross * (a + b - d),
        direct * d + cross * (a - b + c)
    };
  }

public:
  using memory = mesh_lines<comb_path::memory>;

  explicit mesh_filter(const mesh_tuning&) noexcept;

  mesh_filter(const control_values& m, double key, double rate) noexcept
      : mesh_filter(mesh_tuning(m, key, rate)) {}

  const mesh_tuning& tuning() const noexcept {
    return current;
  }

  double frequency(unsigned i, double rate) const noexcept {
    return rate / current.lines[i].ring_period();
  }

  void follow(const mesh_tuning&, double amount) noexcept;
  comb_sample process(
      memory&, mesh_delay&, unsigned side, double input, unsigned outlet
  ) const noexcept;
  std::complex<double> response(double cycles) const noexcept;
};

class mesh_state : public comb_voice<mesh_filter, mesh_delay> {
public:
  void run(const control_values&, double key, double rate, const effect_block&) noexcept;
};

} // namespace knf::dsp
