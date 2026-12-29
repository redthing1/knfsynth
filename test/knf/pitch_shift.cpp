#include "knf/dsp/effects/pitch_shift.hpp"
#include "check.hpp"

#include <complex>
#include <vector>

using namespace knf;
using namespace knf::dsp;

namespace {

void pitch(double hz, double interval, bool reverse = false) {
  constexpr unsigned rate = 48000;
  auto m = defaults(module_kind::transpose);
  m[param::tune] = interval;
  m[param::mix] = 100;
  m[param::type] = reverse;
  pitch_shift shift;
  std::vector<float> left(rate * 2), right(left.size());
  for (unsigned i = 0; i < left.size(); ++i) {
    left[i] = float(.5 * std::sin(signal::tau * hz * i / rate));
    right[i] = -.5f * left[i];
  }
  shift.run(m, rate, {left, right});
  const double target = hz * std::exp2(interval / 12);
  std::complex<double> tone{};
  double power = 0;
  for (unsigned i = rate; i < left.size(); ++i) {
    CHECK(left[i] == -2 * right[i]);
    power += left[i] * left[i];
    tone += std::polar(double(left[i]), -signal::tau * target * i / rate);
  }
  if (target > rate / 2) {
    CHECK(power / rate < 1e-7);
  } else {
    CHECK(std::abs(8 * power / rate - 1) < .005);
    CHECK(2 * std::norm(tone) > .9999 * power * rate);
  }
}

void transitions(double rate) {
  pitch_shift shift;
  auto m = defaults(module_kind::transpose);
  m[param::mix] = 100;
  m[param::tune] = 0;
  stereo x{};
  x.left.fill(.4f);
  shift.run(m, rate, {x.left, x.right});
  CHECK(x.left.front() == .4f);
  double peak = 0;
  for (unsigned i = 0; i < rate; i += quantum) {
    const unsigned mode = unsigned(i / (rate * .13));
    m[param::tune] = mode % 2 ? -24 : 24;
    m[param::time] = mode % 3 ? 120 : 18;
    m[param::type] = mode >= 2;
    m[param::blur] = mode % 2 ? 0 : 100;
    for (unsigned j = 0; j < quantum; ++j) {
      x.left[j] = float(.4 * std::sin(.023 * (i + j)));
    }
    shift.run(m, rate, {x.left, x.right});
    for (unsigned j = 0; j < quantum; ++j) {
      CHECK(x.right[j] == 0 && std::abs(x.left[j]) < .5);
      peak = std::max(peak, std::abs(double(x.left[j])));
    }
  }
  CHECK(peak > .3);
  shift.reset();
  x.clear(quantum);
  shift.run(m, rate, {x.left, x.right});
  for (const auto value : x.left) {
    CHECK(value == 0);
  }
}

} // namespace

void check_pitch_shift() {
  pitch(55, 12);
  pitch(220, -12);
  pitch(440, 12, true);
  pitch(440, 24);
  pitch(14000, 12);
  transitions(minimum_rate);
  transitions(maximum_rate);
}
