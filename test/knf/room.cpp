#include "knf/dsp/effects/room.hpp"
#include "check.hpp"
#include "knf/dsp/block.hpp"
#include "knf/dsp/signal.hpp"

#include <vector>

using namespace knf;
using namespace knf::dsp;

namespace {
struct response {
  std::vector<float> left, right;

  response(room& processor, const control_values& m, double rate, bool strike = true)
      : left(unsigned(rate)), right(left.size()) {
    if (strike) {
      left[0] = 1;
    }
    processor.run(m, rate, {left, right});
  }

  double energy(unsigned start) const {
    double total = 0;
    for (auto i = start; i < left.size(); ++i) {
      total += left[i] * left[i] + right[i] * right[i];
    }
    return total;
  }
};

void check_decay() {
  room processor;
  auto m = defaults(module_kind::room);
  m[param::decay] = 800;
  m[param::damp] = 0;
  m[param::mix] = 100;
  m[param::width] = 100;
  constexpr unsigned rate = 48000;
  for (const double size : {0., 47., 100.}) {
    processor.reset();
    m[param::size] = size;
    const response pulse(processor, m, rate);
    const room_response space(m, rate);
    const unsigned start = space.lead + space.flight.front();
    CHECK(std::ranges::all_of(std::span(pulse.left).first(start), [](float x) {
      return x == 0;
    }));
    CHECK(std::abs(pulse.left[start]) > 1e-5);
    CHECK(std::ranges::any_of(pulse.right, [](float x) { return std::abs(x) > .001; }));

    // the remaining energy should drop 30 dB over half the decay time.
    const double loss = 10 * std::log10(pulse.energy(rate / 5) / pulse.energy(rate * 3 / 5));
    CHECK(std::abs(loss - 30) < 2);
  }

  processor.reset();
  CHECK(response(processor, m, rate, false).energy(0) == 0);
}

void check_resize() {
  room processor;
  for (double rate : {minimum_rate, 44100., 96000., maximum_rate}) {
    auto m = defaults(module_kind::room);
    m[param::width] = 0;
    m[param::mix] = 100;
    processor.reset();

    // traverse the longest pre-delay and feedback memories, then move
    // both taps during the tail. the wet signal must stay mono here.
    std::array<float, 1024> left{}, right{};
    double peak = 0;
    for (unsigned i = 0; i < 180; ++i) {
      m[param::time] = i < 100 || i % 3 ? 150 : 0;
      m[param::size] = i < 100 || i % 2 ? 100 : 0;
      m[param::decay] = i % 2 ? 12000 : 90;
      m[param::damp] = i % 3 ? 0 : 100;
      left.fill(0);
      right.fill(0);
      right.front() = 1;
      processor.run(m, rate, {left, right});
      CHECK(left == right);
      for (const auto value : left) {
        CHECK(std::isfinite(value));
        peak = std::max(peak, std::abs(double(value)));
      }
    }
    CHECK(peak > .0001 && peak < 2);
  }
}
} // namespace

void check_room() {
  check_decay();
  check_resize();
}
