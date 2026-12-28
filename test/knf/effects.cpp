#include "check.hpp"
#include "knf/dsp/effects/effect.hpp"
#include "knf/dsp/signal.hpp"

using namespace knf;
using namespace knf::dsp;

namespace {
void check_chorus() {
  auto m = defaults(module_kind::chorus);
  m[param::mix] = 100;
  m[param::depth] = 0;
  m[param::time] = 5;
  m[param::type] = 0;
  constexpr double rate = 48000;
  constexpr auto lag = 240u;
  chorus voice;
  std::array<float, 1024> impulse{}, silent{};
  impulse[0] = 1;
  voice.run(m, rate, impulse, silent);
  for (unsigned i = 0; i < lag; ++i) {
    CHECK(impulse[i] == 0);
  }
  CHECK(impulse[lag] > .98f);
  CHECK(std::ranges::all_of(silent, [](auto x) { return x == 0; }));

  voice.reset();
  impulse.fill(0);
  voice.run(m, rate, impulse, silent);
  CHECK(std::ranges::all_of(impulse, [](auto x) { return x == 0; }));

  // exercise both ring boundaries, sign changes in the feedback loop and
  // the full range of the moving interpolator at extreme device rates.
  for (double sr : {8000., 44100., 96000., 384000.}) {
    voice.reset();
    for (unsigned n = 0; n < 90; n++) {
      m[param::time] = n % 3 ? 20 : .5;
      m[param::depth] = n % 3 ? 8 : 0;
      m[param::type] = n % 4 ? 1 : 0;
      m[param::rate] = 6;
      m[param::feedback] = n % 2 ? 75 : -75;
      for (unsigned i = 0; i < impulse.size(); ++i) {
        impulse[i] = float(signal::sine(i * .083));
      }
      voice.run(m, sr, silent, impulse);
      CHECK(std::ranges::all_of(impulse, [](auto x) {
        return std::isfinite(x) && std::abs(x) < 8;
      }));
    }
  }
}
} // namespace

void check_effects() {
  check_chorus();
  for (int i = -20000; i <= 20000; ++i) {
    const double value = double(i) / 10000;
    CHECK(std::abs(signal::saturation(value) - std::tanh(value)) < 2e-12);
  }

  constexpr double sample_rate = 48000;
  const auto original = defaults(module_kind::filter);
  auto next = defaults(module_kind::ladder);
  std::array<float, 64> block{};
  filter_state filter;
  block.front() = 1;
  filter.run(original, 60, sample_rate, block);

  filter_change swap{filter, original};
  filter_state ladder;
  for (int step = 0; step < 7; ++step) {
    block.fill(.317f);
    auto before = block;
    auto old = block;
    filter.run(original, 60, sample_rate, old);
    ladder.run(next, 60, sample_rate, block);
    const auto fresh = block;
    swap.apply(before, block, 60, sample_rate);
    if (!step) {
      CHECK(old[0] == block[0]);
    }
    if (step >= 5) {
      CHECK(fresh == block);
    }
  }

  CHECK(swap.elapsed >= sample_rate * .006);

  for (double rate : {32000., 44100., 48000., 96000.}) {
    filter_state state;
    next[param::q] = next[param::bass] = 100;
    for (unsigned j = 0; j < 1000; ++j) {
      next[param::cut] = j % 3 ? 20 : 20000;
      next[param::push] = j % 2 ? 36 : 0;
      for (unsigned i = 0; i < block.size(); ++i) {
        block[i] = float(25 * std::sin(.17 * (j * block.size() + i)));
      }
      state.run(next, 60, rate, block);
      CHECK(std::isfinite(state.a) && std::isfinite(state.b));
      CHECK(std::isfinite(state.c) && std::isfinite(state.d));
      for (float x : block) {
        CHECK(std::isfinite(x) && std::abs(x) < 300);
      }
    }

    next[param::cut] = 500;
    next[param::q] = 60;
    for (unsigned i = 0; i < rate; i += block.size()) {
      block.fill(0);
      state.run(next, 64, rate, block);
    }
    CHECK(std::abs(block.back()) < .00001);
  }

  resonator_state z;
  const auto shape = make_drawing(mode_levels{1, .82, .63, .56, .47, .39, .3, .23});
  const auto body = defaults(module_kind::body);
  block.fill(0);
  block.front() = .1f;
  z.run({body, shape}, 60, sample_rate, block);
  block.fill(0);
  z.run({body, shape}, 60, sample_rate, block);
  CHECK(std::abs(block[4]) > 1e-6);
  for (int i = 0; i < 2000; ++i) {
    block.fill(0);
    z.run({body, shape}, 60, sample_rate, block);
  }
  CHECK(std::abs(block[4]) < 1e-10);
}
