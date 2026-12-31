#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/sources/slice.hpp"
#include "knf/patch/module.hpp"

#include <memory>

namespace knf::dsp {
struct source_input;
struct source_output;

// One tape per Receive, shared by its voices. The first key holds a half
// second of stereo history. A later key can read a different part of it.
class receive_tape {
  struct sample {
    float l, r;
  };

  std::unique_ptr<sample[]> data;
  std::int64_t head{}, held{-1}, until{-1};
  unsigned size{};
  unsigned captured_length{}, captured_back{};
  bool backwards{};

  void hold(const source_input&, const render_slice&, const control_values&) noexcept;
  sample read(const stereo&, std::int64_t) const noexcept;
  friend struct receive_voice;

public:
  struct window {
    double age, back, length;
  };

  window cut(double rate) const noexcept;
  void prepare(double rate);
  void reset() noexcept;
  unsigned extract(std::span<float>) const noexcept;
  void write(const stereo&, unsigned frames) noexcept;
};

struct receive_voice {
  std::int64_t start{}, captured{-1};
  double position{};
  unsigned length{};
  double expected{-1};
  bool reverse{};

  double render(
      const control_values&, const render_slice&, const source_input*, source_output&
  ) noexcept;
};
} // namespace knf::dsp
