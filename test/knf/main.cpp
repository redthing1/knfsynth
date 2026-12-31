#include "check.hpp"
#include "knf/dsp/signal.hpp"

using namespace knf;

void check_spectrum();
void check_effects();
void check_compressor();
void check_lift();
void check_delay();
void check_trails();
void check_pitch_shift();
void check_follower();
void check_room();
void check_shifter();
void check_phaser();
void check_diffuser();
void check_convolver();
void check_snare();
void check_string();
void check_comb();
void check_bridge();
void check_contact();
void check_receive();
void check_sources();
void check_source_peak();
void check_formant();
void check_operator();
void check_wrap();
void check_projected_cycle();
void check_wavetable();
void check_unison();
void check_patch();
void check_playing();
void check_repeat();
void check_part_stack();
void check_instrument();

int main() {
  check_spectrum();
  check_effects();
  check_compressor();
  check_lift();
  check_delay();
  check_trails();
  check_pitch_shift();
  check_follower();
  check_room();
  check_shifter();
  check_phaser();
  check_diffuser();
  check_convolver();
  check_snare();
  check_string();
  check_comb();
  check_bridge();
  check_contact();
  check_receive();
  check_sources();
  check_source_peak();
  check_formant();
  check_operator();
  check_wrap();
  check_projected_cycle();
  check_wavetable();
  check_unison();
  check_patch();
  check_playing();
  check_repeat();
  check_part_stack();
  check_instrument();

  const auto* cutoff = port(module_kind::filter, "cut");
  CHECK(cutoff && cutoff->logarithmic);
  CHECK(cutoff->field == port(module_kind::ladder, "cut")->field);
  CHECK(signal::modulate(*cutoff, 470, 12) == 940);
  CHECK(signal::modulate(*cutoff, 12000, 12) == cutoff->maximum);

  auto m = defaults(module_kind::amp);
  m[param::wait] = 2;
  m[param::a] = 3;
  m[param::r] = 7;
  const signal::envelope curve(m, 4);
  CHECK(curve(2) == 0);
  CHECK(curve(4) == 2. / 3.);
  CHECK(curve(5) > 0 && curve(5) < curve(4));
  CHECK(curve(11) == 0);

  CHECK(std::abs(signal::sine(-.25) + 1) < 1e-7);
  CHECK(std::isfinite(signal::sine(-1e-19)));
  const auto output = defaults(module_kind::main);
  CHECK(std::abs(signal::touch(0, 0, output.floor()) - .115) < 1e-12);
  CHECK(signal::touch(.25, 0, 0) == .25);
  CHECK(signal::touch(.15, -40, 100) == 1);
  CHECK(signal::touch(1, 70, 25) == 1);

  auto zone = defaults(module_kind::part);
  zone[param::key_low] = 48;
  CHECK(signal::zone(zone, 43, 127) == 0);
  CHECK(signal::zone(zone, -1, 127) == 1);

  zone[param::key_fade] = 1;
  zone[param::vel_high] = 100;
  zone[param::fade] = 1;
  CHECK(std::abs(signal::zone(zone, 48, 100) - .5) < 1e-6);
  CHECK(std::abs(signal::zone(zone, 48, -1) - std::sqrt(.5)) < 1e-6);
  CHECK(signal::zone(zone, -1, 98) == 1);
  CHECK(signal::zone(zone, 49, 99) == 1);
  CHECK(signal::zone(zone, 49, 101) == 0);
}
