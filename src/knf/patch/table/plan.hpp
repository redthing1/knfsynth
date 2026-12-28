#pragma once

#include "knf/patch/wavetable.hpp"

namespace knf::table {

// producers need only the previous source cycles to plan a change. a worker
// can discard each set of rendered samples as soon as it has sent them.
struct inventory {
  struct entry {
    const wavetable::cycle* samples;
    bool first;
  };

  table_mode mode{};
  table_group group{};
  std::vector<entry> frames;
};

enum class edge { none, reuse, build };

struct step {
  const wavetable::point* input;
  double row;
  unsigned reuse; // one-based index in the previous drawing, or zero
  edge incoming;
};

bool same(const wavetable::cycle&, const wavetable::cycle&) noexcept;
std::vector<step> plan(
    std::span<const wavetable::row>, table_mode, const inventory&, table_group
);

} // namespace knf::table
