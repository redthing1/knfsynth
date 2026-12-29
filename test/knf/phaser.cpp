#include "knf/dsp/effects/phaser.hpp"
#include "check.hpp"

using namespace knf;
using namespace knf::dsp;

namespace {

void response(double rate, double spread, double mix) {
  auto m = defaults(module_kind::phaser);
  m[param::mix] = mix;
  m[param::cut] = 1070;
  m[param::spread] = spread;
  m[param::q] = 60;
  const phaser_bank bank(m, rate);
  phaser effect;
  std::array<float, 16384> audio{1}, wet{};
  effect.run(bank, audio, wet);
  double energy = 0;
  for (const double sample : wet) {
    energy += sample * sample;
  }
  CHECK(std::abs(energy - 1) < 1e-6);
  for (const double hz : {93., 300., 1070., 4080., 7000.}) {
    const auto step = std::polar(1., -signal::tau * hz / rate);
    std::complex<double> z = 1, measured{};
    for (const double sample : audio) {
      measured += z * sample;
      z *= step;
    }
    CHECK(std::abs(measured - bank.at(hz).value) < 1e-6);
    if (mix == 100) {
      const auto slope = std::arg(bank.at(hz + .01).value / bank.at(hz - .01).value);
      CHECK(std::abs(bank.at(hz).delay_ms + 1000 * slope / (.02 * signal::tau)) < 1e-5);
    }
  }
  if (!spread && mix == 50) {
    CHECK(std::abs(bank.at(1070).value) < 1e-10);
  }
  std::array<double, 2 * phaser_bank::limit> turns;
  bank.crossings(std::span(turns).first(2 * bank.count - 1));
  for (unsigned i = 1; i < 2 * bank.count; ++i) {
    const double expected = i % 2 ? 1 - mix * .02 : 1;
    CHECK(std::abs(bank.at(turns[i - 1]).value - expected) < .0001);
  }
}

void dispersion(double rate) {
  auto m = defaults(module_kind::phaser);
  m[param::mix] = 100;
  m[param::notches] = phaser_bank::limit;
  m[param::cut] = 2930;
  m[param::spread] = .23;
  m[param::q] = 54;
  const phaser_bank bank(m, rate);
  CHECK(bank.at(2600).delay_ms > bank.at(200).delay_ms + 20);
  std::array<double, 2 * phaser_bank::limit - 1> turns;
  bank.crossings(turns);
  for (unsigned i = 0; i < turns.size(); ++i) {
    CHECK(!i || turns[i] > turns[i - 1]);
    CHECK(std::abs(bank.at(turns[i]).value - (i % 2 ? 1. : -1.)) < 1e-6);
  }
}

void sweep() {
  auto m = defaults(module_kind::phaser);
  m[param::notches] = phaser_bank::limit;
  m[param::mix] = 100;
  phaser effect;
  double energy = 0;
  for (unsigned i = 0; i < 2500; ++i) {
    m[param::q] = i % 7 == 1 ? 100 : 0;
    m[param::cut] = i < 200 && (i / 4) % 2 ? 65 : 2800;
    std::array<float, 32> audio{float(i == 0)};
    effect.run(phaser_bank(m, 44100), audio);
    for (double x : audio) {
      energy += x * x;
    }
  }
  CHECK(std::abs(energy - 1) < 1e-6);
}

} // namespace

void check_phaser() {
  for (double rate : {32000., 44100., 96000.}) {
    dispersion(rate);
    response(rate, 0, 50);
    response(rate, 3, 100);
    response(rate, 4, 37);
  }
  sweep();
}
