#pragma once

#include "knf/dsp/block.hpp"
#include "knf/patch/module.hpp"

namespace knf::dsp {

struct render_slice {
  double rate, hz, age_ms;
  unsigned frames;
  unsigned elapsed{}, remaining{};
};

struct source_output {
  sample_block audio, upper, wrap;
};

struct source_input {
  sample_block phase, frequency, ring, sync;
  void clear(unsigned n) noexcept;
  void add(const source_output&, const control_values&, const render_slice&) noexcept;
};

struct harmonic_state {
  harmonic_frames shape{};
  std::array<double, limits::harmonics> base{}, delta{}, levels{};
  double tilt{}, odd{}, morph{-1}, scale{};
  unsigned roll{};

  void update(const control_values&, const harmonic_frames&, unsigned count) noexcept;
};

struct noise_random {
  std::uint32_t seed{}, bits{};
  double next() noexcept;
};

struct noise_source {
  noise_random random;
  int counter{};
  double pink1{}, pink2{}, pink3{};
  double phase{}, side{.13}, sub{}, held{}, last{};

  void render(const control_values&, const render_slice&, sample_block&) noexcept;
};

struct playback_cursor {
  double position{}, expected{-1}, remainder{};
  void restart(const render_slice&, double speed) noexcept;
  double begin_scan(const render_slice&, double period, double speed = 1.) noexcept;
  void advance(double distance) noexcept;
};

struct field_source {
  playback_cursor play;

  struct band_state {
    double a{}, b{}, gain{}, x{}, y{}, level{}, delta{};
  };

  noise_random random;
  std::array<band_state, noise_field::edges.size() - 1> bands{};
  double shift{}, focus{}, tilt{};

  void retune(const control_values&, double frequency, double rate) noexcept;
  void follow(const noise_field&, double time, unsigned frames, bool fresh) noexcept;
  double render(
      const control_values&, const noise_field&, const render_slice&, sample_block&
  ) noexcept;
};

struct sample_source {
  playback_cursor play;
  node_id file{};
  double render(
      const control_values&, const recording&, const render_slice&, sample_block&
  ) noexcept;
};

struct partial_source {
  playback_cursor play;
  std::array<double, partial_bank::capacity> cycles{};
  double render(
      const control_values&, const partial_bank&, const render_slice&, source_output&
  ) noexcept;
};

struct oscillator_state {
  double phase{}, side{.13}, sub{}, density{};

  bool advance(double cycles, double sync) noexcept;
  void render(
      module_view, harmonic_state*, const render_slice&, const source_input*, source_output&
  ) noexcept;
};

// one persistent state per source per active note. The sample and modulation
// blocks are borrowed for one render slice, shared across all the voices.
struct source_state {
  oscillator_state oscillator;
  std::variant<
      std::monostate,
      harmonic_state,
      noise_source,
      field_source,
      sample_source,
      partial_source>
      state;
  double level{-1}, cursor{-1};

  void reset(module_kind) noexcept;
  void render(module_view, const render_slice&, const source_input*, source_output&) noexcept;
  void mix(
      module_view,
      const render_slice&,
      const source_output&,
      sample_block& dry,
      sample_block& send
  ) noexcept;
};

} // namespace knf::dsp
