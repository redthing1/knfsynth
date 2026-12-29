#include "knf/dsp/effects/convolver.hpp"
#include "check.hpp"

#include <vector>

using namespace knf;
using namespace knf::dsp;

namespace {
struct cut {
  std::shared_ptr<recording> take = std::make_shared<recording>();
  drawing_data shape = recording_ptr(take);
  control_values m = defaults(module_kind::convolve);

  cut(unsigned count, double rate) {
    take->rate = rate;
    take->audio.resize(count);
    m[param::mix] = 100;
    m[param::time] = 64;
    m[param::fade] = 0;
  }

  module_view model() const {
    return {m, shape};
  }

  std::vector<float> response(double rate) const {
    std::vector<float> h(convolver::capacity);
    h.resize(convolver::response(m, take->audio, take->rate, rate, h));
    return h;
  }
};

// The impulse should line up at every boundary between the direct,
// short and long taps, independently of host and note event boundaries.
void sparse() {
  constexpr unsigned count = 2049;
  cut ir(count, 48000);
  double power = 0;
  for (unsigned k : {0, 1, 62, 63, 64, 65, 127, 128, 191, 192, 255, 256, 257, 509, 512, 2048}) {
    const float x = std::sin(1.71 * k + 1);
    ir.take->audio[k] = x;
    power += double(x) * x;
  }
  const auto response = ir.response(48000);
  CHECK(response.size() == count);
  const float scale = response.front() / ir.take->audio.front();
  CHECK(scale > 0 && scale <= 1. / std::sqrt(power) + 1e-6);
  std::vector<float> left(4568), right(left.size());
  left[0] = 1;
  left[255] = -.25f;
  right[64] = .8f;
  right[2145] = .4f;
  convolver processor;
  for (unsigned i = 0; i < left.size();) {
    const auto frames = std::min<int>(1 + (i * 31) % 97, left.size() - i);
    processor.run(
        ir.model(),
        48000,
        {std::span(left).subspan(i, frames), std::span(right).subspan(i, frames)}
    );
    i += frames;
  }
  auto hit = [&](unsigned i) { return i < count ? ir.take->audio[i] * scale : 0.f; };
  for (unsigned i = 0; i < left.size(); ++i) {
    CHECK(std::abs(left[i] - hit(i) + .25 * hit(i - 255)) < 2e-6);
    CHECK(std::abs(right[i] - .8 * hit(i - 64) - .4 * hit(i - 2145)) < 2e-6);
  }
}

void reference() {
  cut ir(3000, 44100);
  for (unsigned i = 0; i < ir.take->audio.size(); ++i) {
    ir.take->audio[i] = float(.2 * std::cos(.13 * i) * std::sin(.004 * i * i));
  }
  ir.m[param::start] = 12;
  ir.m[param::pitch] = -7.25;
  ir.m[param::time] = 51.25;
  ir.m[param::fade] = 31;
  ir.m[param::reverse] = 1;
  const auto response = ir.response(48000);
  CHECK(response.size() > 3300);
  CHECK(response.size() < 4000);
  std::vector<float> input(6700);
  for (unsigned i = 0; i < input.size(); ++i) {
    input[i] = float(.08 * std::sin(i * .073) + .2 * std::sin(i * i * .37));
  }
  auto left = input;
  std::vector<float> right(input.size());
  convolver processor;
  processor.run(ir.model(), 48000, {left, right});
  for (unsigned i = 0; i < input.size(); ++i) {
    double direct = 0;
    for (unsigned k = 0; k < response.size() && k <= i; ++k) {
      direct += double(input[i - k]) * response[k];
    }
    CHECK(std::abs(left[i] - direct) < 1e-5);
    CHECK(std::abs(right[i]) < 1e-5);
  }
  processor.reset();
  std::fill(left.begin(), left.end(), 0);
  std::fill(right.begin(), right.end(), 0);
  processor.run(ir.model(), 48000, {left, right});
  for (unsigned i = 0; i < left.size(); ++i) {
    CHECK(!left[i] && !right[i]);
  }
}

void move() {
  cut ir(1201, 48000);
  ir.take->audio[0] = 1;
  ir.take->audio[600] = -1;
  ir.m[param::time] = 4;
  convolver processor;
  std::vector<float> l(711, 1), r(711, -1);
  processor.run(ir.model(), 48000, {l, r});
  CHECK(l.front() == 1 && r.front() == -1);
  ir.m[param::start] = 50;
  l.assign(1800, 1);
  r.assign(l.size(), -1);
  processor.run(ir.model(), 48000, {l, r});
  CHECK(l.front() == 1);
  CHECK(l.back() == -1);
  for (unsigned i = 1; i < l.size(); ++i) {
    CHECK(std::abs(l[i] - l[i - 1]) < .01);
    CHECK(l[i] == -r[i]);
  }
}

// Every partition must change over at the same instant, even when the
// response is longer than the fade and the controls change mid-block.
void change_material() {
  cut a(5800, 96000), b(5800, 96000);
  CHECK(a.take->id != b.take->id);
  for (unsigned tap : {51, 116, 295, 543, 1397, 2889, 5753}) {
    a.take->audio[tap] = .25f;
    b.take->audio[tap] = -.25f;
  }
  convolver effect;
  std::vector<float> l(7943, 1), r(7943, -1);
  effect.run(a.model(), 96000, {l, r});
  const float before = l.back();
  CHECK(before > 2);
  l.assign(4096, 1);
  r.assign(l.size(), -1);
  effect.run(b.model(), 96000, {l, r});
  CHECK(std::abs(l.front() - before) < 1e-5);
  CHECK(std::abs(l.back() + before) < 1e-5);
  for (unsigned i = 1; i < l.size(); ++i) {
    const float delta = l[i - 1] - l[i];
    CHECK(std::abs(l[i] + r[i]) < 1e-5);
    CHECK(std::abs(delta) < 1e-5 || std::abs(delta - 2 * before / 512) < 1e-5);
  }
}

void monitor() {
  cut ir(512, 48000);
  ir.take->audio.back() = 1;
  ir.m[param::reverse] = 1;
  ir.m[param::mix] = 0;
  ir.m[param::trim] = -6;
  convolver effect;
  std::array<float, 3> l{.5f}, r{0, -.5f}, a{}, b{};
  effect.run(ir.model(), 48000, {l, r, {a, b}});
  CHECK(l[0] == .5f && r[1] == -.5f);
  CHECK(std::abs(a[0] - .5 * signal::gain(-6)) < 1e-6);
  CHECK(a[0] == -b[1] && !b[0] && !a[1]);
}

void longest() {
  cut ir(12288, 192000);
  ir.take->audio.back() = 1;
  ir.m[param::pitch] = -12;
  const auto taps = ir.response(maximum_rate);
  CHECK(taps.size() == convolver::capacity);
  std::vector<float> l(taps.size() + 384), r(l.size());
  l.front() = 1;
  convolver effect;
  effect.run(ir.model(), maximum_rate, {l, r});
  for (unsigned i = 0; i < l.size(); ++i) {
    CHECK(std::abs(l[i] - (i < taps.size() ? taps[i] : 0)) < 1e-6);
    CHECK(std::abs(r[i]) < 1e-6);
  }
}
} // namespace

void check_convolver() {
  sparse();
  reference();
  move();
  change_material();
  monitor();
  longest();
}
