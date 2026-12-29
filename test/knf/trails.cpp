#include "knf/dsp/effects/trails.hpp"
#include "check.hpp"

#include <vector>

using namespace knf;
using namespace knf::dsp;

namespace {

control_values grid(unsigned step, double ms) {
  auto m = defaults(module_kind::trails);
  m[param::time] = ms;
  m[param::spread] = m[param::feedback] = 0;
  m[param::mix] = 100;
  for (auto key : catalog::trail_bands) {
    m[key] = step;
  }
  return m;
}

struct buffer {
  std::vector<float> l, r;

  explicit buffer(unsigned n) : l(n), r(n) {}

  stereo_block block() {
    return {l, r};
  }
};

// Coincident arrivals should recover the input, including phase, even at
// cutoffs, different device rates and events that divide an analysis window.
void rejoin() {
  trails processor;
  for (double rate : {8000, 10240, 32000, 44100, 48000, 96000, 192000, 384000}) {
    processor.reset();
    const auto m = grid(1, 25);
    const auto n = unsigned(std::round(rate * .025));
    const trail_grid map(m, rate, 172);
    CHECK(map.edge(1, rate) >= 80 && map.edge(1, rate) < 160);
    CHECK(n >= 3 * ((1u << map.octaves) - 1) + quantum);
    buffer x(4 * n);
    for (unsigned i = 0; i < 2 * n; ++i) {
      x.l[i] = float(std::sin(i * i * .031));
      x.r[i] = i % 2 ? -.3f : .14f;
    }
    const buffer dry = x;
    for (unsigned i = 0; i < x.l.size();) {
      const unsigned count = std::min(1 + i % 139, unsigned(x.l.size()) - i);
      processor.run(
          m, rate, 172, {std::span(x.l).subspan(i, count), std::span(x.r).subspan(i, count)}
      );
      i += count;
    }
    for (unsigned i = 0; i < x.l.size(); ++i) {
      CHECK(std::abs(x.l[i] - (i < n ? 0 : dry.l[i - n])) < 4e-7);
      CHECK(std::abs(x.r[i] - (i < n ? 0 : dry.r[i - n])) < 4e-7);
    }
  }
}

void separate() {
  auto m = grid(1, 100);
  m[catalog::trail_bands[0]] = 3;
  buffer x(18000);
  for (unsigned i = 0; i < 3600; ++i) {
    x.l[i] = 1;
    x.r[i] = i % 2 ? -1 : 1;
  }
  trails processor;
  processor.run(m, 48000, 120, x.block());
  CHECK(std::abs(x.l[6600]) < 1e-6);
  CHECK(x.r[6600] == 1);
  CHECK(x.l[16200] == 1);
  CHECK(std::abs(x.r[16200]) < 1e-6);
}

void change_grid() {
  trails processor;
  buffer first(2400), after(18000);
  first.l[0] = 1;
  after.r[4000] = .75f;
  processor.run(grid(3, 125), 48000, 144, first.block());
  processor.run(grid(1, 125), 48000, 144, after.block());
  CHECK(std::abs(after.l[15000 - first.l.size()] - 1) < 1e-6);
  CHECK(std::abs(after.r[9000] - .75f) < 1e-6);
  first.l.back() = 1;
  processor.run(grid(8, 500), 48000, 45, first.block());
  processor.reset();
  buffer silent(200000);
  processor.run(grid(1, 125), 48000, 120, silent.block());
  for (auto sample : silent.l) {
    CHECK(sample == 0);
  }
}

void repeats() {
  struct mute final : feedback_path {
    void process(stereo& audio, unsigned, unsigned n) noexcept override {
      audio.clear(n);
    }
  } gate;

  auto m = grid(2, 50);
  m[param::feedback] = 50;
  for (bool closed : {false, true}) {
    trails processor;
    buffer x(18000);
    x.l[0] = 1;
    processor.run(m, 48000, 120, x.block(), closed ? &gate : nullptr);
    CHECK(std::abs(x.l[4800] - 1) < 1e-6);
    CHECK(std::abs(x.l[9600] - (closed ? 0 : .5)) < 1e-6);
    CHECK(std::abs(x.l[14400] - (closed ? 0 : .25)) < 1e-6);
  }
}

void freeze() {
  trails processor;
  auto m = grid(3, 50);
  buffer x(2500);
  x.l[0] = 1;
  processor.run(m, 48000, 120, x.block());
  processor.freeze(true);
  const auto length = processor.loop_frames();
  CHECK(length == 19200);
  buffer loop(3 * length);
  loop.r[6000] = 1;
  buffer top(3 * length);
  processor.run(
      grid(1, 125),
      48000,
      132,
      {loop.l, loop.r, {top.l, top.r}},
      nullptr,
      feedback_path::outlet + trail_grid::bands
  );
  CHECK(top.l[4700 + 3] == .5f);
  CHECK(top.r[6000 + 3] == 0);
  for (unsigned i = 0; i < loop.l.size(); ++i) {
    CHECK(std::abs(loop.l[i] - (i % length == 4700 ? 1 : 0)) < 1e-6);
    CHECK(std::abs(loop.r[i]) < 1e-6);
  }
  processor.freeze(false);
  buffer tail(2 * length);
  processor.run(m, 48000, 120, tail.block());
  CHECK(std::abs(tail.l[4700] - 1) < 1e-6);
  CHECK(std::abs(tail.l[length + 4700]) < 1e-6);
}
} // namespace

void check_trails() {
  rejoin();
  separate();
  change_grid();
  repeats();
  freeze();
}
