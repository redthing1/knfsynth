#include "knf/dsp/effects/diffuser.hpp"
#include "check.hpp"

#include <vector>

using namespace knf;
using namespace knf::dsp;

namespace {

struct burst {
  double centre{}, peak{};
  unsigned count{};

  burst(double rate, double time, double density, double bias) {
    auto m = defaults(module_kind::diffuser);
    m[param::time] = time;
    m[param::density] = density;
    m[param::balance] = bias;
    m[param::mix] = 100;
    diffuser effect;
    const auto length = diffuser::length(m, rate);
    std::vector<float> left(length * 2 + 1), right(left.size());
    left[0] = right[0] = 1;
    effect.run(m, rate, {left, right});
    double energy = 0, l = 0, r = 0;
    for (unsigned i = 0; i < left.size(); ++i) {
      const double power = .5 * (left[i] * left[i] + right[i] * right[i]);
      if (i > length) {
        CHECK(power == 0);
      }
      energy += power;
      l += left[i];
      r += right[i];
      peak = std::max(peak, power);
      centre += power * i / length;
      if (power > 1e-6) {
        ++count;
      }
    }
    CHECK(std::abs(energy - 1) < 1e-6);
    CHECK(std::abs(l - 1) < 1e-5);
    CHECK(std::abs(r - 1) < 1e-5);
  }
};

void moving() {
  diffuser effect;
  auto m = defaults(module_kind::diffuser);
  m[param::mix] = 0;
  double energy = 0;
  for (unsigned i = 0; i < 180; ++i) {
    m[param::balance] = i % 5 ? -100 : 100;
    m[param::density] = i % 7 ? 80 : 5;
    std::array<float, 32> l{float(i == 0)}, r{}, wet_l{}, wet_r{};
    effect.run(m, 48000, {l, r, {wet_l, wet_r}});
    for (unsigned j = 0; j < l.size(); ++j) {
      CHECK(l[j] == (i == 0 && j == 0 ? 1 : 0));
      CHECK(r[j] == 0);
      energy += wet_l[j] * wet_l[j] + wet_r[j] * wet_r[j];
    }
  }
  CHECK(std::abs(energy - 1) < 1e-6);
}

void resize() {
  diffuser whole, chopped;
  auto m = defaults(module_kind::diffuser);
  m[param::mix] = 100;
  constexpr double rate = 44100;
  for (unsigned i = 0; i < 150; ++i) {
    m[param::time] = i % 13 < 6 ? 3 : 240;
    std::array<float, 161> l{}, r{};
    for (unsigned j = 0; j < l.size(); ++j) {
      l[j] = float(std::cos(.012 * (i * l.size() + j)));
      r[j] = -l[j];
    }
    auto a = l, b = r;
    whole.run(m, rate, {l, r});
    const unsigned split = (i * 13) % 160 + 1;
    chopped.run(m, rate, {std::span(a).first(split), std::span(b).first(split)});
    chopped.run(m, rate, {std::span(a).subspan(split), std::span(b).subspan(split)});
    CHECK(a == l && b == r);
    for (unsigned j = 0; j < l.size(); ++j) {
      CHECK(std::max(std::abs(l[j]), std::abs(r[j])) < 4);
    }
  }
  whole.reset();
  std::array<float, 12000> l{}, r{};
  whole.run(m, rate, {l, r});
  for (unsigned j = 0; j < l.size(); ++j) {
    CHECK(l[j] == 0 && r[j] == 0);
  }
}

} // namespace

void check_diffuser() {
  for (double rate : {8000., 44100., 96000., 384000.}) {
    const burst sparse(rate, 3, 0, 0);
    CHECK(sparse.count == 2 && std::abs(sparse.centre - .5) < 1e-6);
    const burst dense(rate, 240, 100, 0);
    CHECK(dense.count > 1000 && dense.peak < .02);
    CHECK(burst(rate, 64, 55, -100).centre < .35);
    CHECK(burst(rate, 64, 55, 100).centre > .65);
  }
  moving();
  resize();
}
