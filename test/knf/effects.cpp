#include "check.hpp"
#include "knf/dsp/effects/chorus.hpp"
#include "knf/dsp/effects/drive.hpp"
#include "knf/dsp/effects/effect.hpp"
#include "knf/dsp/effects/filter.hpp"
#include "knf/dsp/effects/phase_match.hpp"
#include "knf/dsp/effects/resonator.hpp"
#include "knf/dsp/signal.hpp"

#include <algorithm>
#include <initializer_list>

using namespace knf;
using namespace knf::dsp;

namespace {

void check_silent_alignment() {
  const auto tail = [](unsigned depth, bool split) {
    phase_match match;
    match.prepare(1, 1);
    sample_block left{}, right{};
    std::array audio{&left, &right};
    match.apply(0, 1, audio, 8, 48000);

    // the first signal can arrive on the right while the path fades out.
    if (split) {
      match.apply(0, depth, audio, 11, 48000);
    }
    const unsigned onset = split ? 0 : 11;
    right[onset] = 1;
    match.apply(0, depth, audio, onset + 1, 48000);

    right = {};
    match.apply(0, depth, audio, quantum, 48000);
    CHECK(std::ranges::any_of(right, [](float x) { return x != 0; }));
    return right;
  };
  for (unsigned depth : {0u, 1u}) {
    CHECK(tail(depth, true) == tail(depth, false));
  }
}

void check_complex_gain(control_values m, bool driven = false) {
  constexpr double rate = 48000;
  // a parallel dry path makes this sensitive to resampler phase.
  m[param::mix] = 57;
  m[param::trim] = -3;
  filter_state state;
  std::array<float, 8192> wave{};
  constexpr float impulse = 1e-6f;
  wave[0] = impulse;
  static constexpr std::array<float, 8192> silence{};
  if (driven) {
    m[param::fm] = 24;
  }
  state.run(m, 60, rate, {wave}, true, driven ? std::span(silence) : std::span<const float>{});
  for (double frequency : {113., 2200., 5911., 9733., 21239.}) {
    std::complex<double> measured{};
    const auto step = std::polar(1., -signal::tau * frequency / rate);
    std::complex<double> phase = 1.;
    for (auto sample : wave) {
      measured += double(sample) * phase;
      phase *= step;
    }
    const auto expected = filter_response(m, frequency, 60, rate, {}, driven);
    CHECK(std::abs(measured / double(impulse) - expected) < 2e-5);
  }
}

void check_shared_cutoff() {
  cutoff_sweeps sweeps;
  std::array<filter_state, 6> shared, independent;
  auto m = defaults(module_kind::filter);
  const auto render = [&](unsigned frames, double hz, bool diverge = false) {
    for (unsigned i = 0; i < shared.size(); ++i) {
      m[param::type] = i % 5;
      m[param::q] = 7 + 11 * i;
      m[param::cut] = (i % 2 ? hz : hz * .5) + (diverge && i == 5 ? 200 : 0);

      sample_block signal{}, reference{};
      signal[0] = reference[0] = float(i + 1) * .125f;
      shared[i].run(m, 60, 48000, {std::span(signal).first(frames), {}, &sweeps});
      independent[i].run(m, 60, 48000, {std::span(reference).first(frames)});
      CHECK(signal == reference);
    }
  };

  // voices can reach the same target from different points on an unfinished ramp.
  render(64, 320);
  render(17, 4100);
  render(13, 4100, true);
  render(9, 700);
  render(55, 700);
  render(64, 8500);
  render(64, 8500);
}

void check_filter_ringing(control_values m) {
  constexpr double rate = 48000;
  filter_state state;
  std::array<float, 8192> wave{};

  // a short impulse starts the oscillator. tracking one octave up makes
  // the full cycle 48 samples. compare opposite and equal phases.
  m[param::cut] = 500;
  m[param::key] = 100;
  m[param::q] = 100;
  m[param::mix] = 100;
  m[param::trim] = 0;
  wave[0] = .1f;
  state.run(m, 72, rate, {wave});
  const auto peak = *std::max_element(wave.end() - 1024, wave.end());
  CHECK(peak > .1f && peak < .5f);
  for (unsigned i = 7100; i < 8000; ++i) {
    CHECK(std::abs(wave[i] - wave[i + 48]) < .002f);
    CHECK(std::abs(wave[i] + wave[i + 24]) < .002f);
  }

  // the same filter on a shared bus must return to digital silence.
  filter_state shared;
  wave.fill(0);
  wave[0] = .1f;
  shared.run(m, 72, rate, {wave}, false);
  CHECK(shared.peaks.input > 0 && *std::max_element(wave.begin(), wave.begin() + 1800) > .1f);
  CHECK(std::all_of(wave.begin() + 4096, wave.end(), [](float x) { return x == 0; }));
}

void check_sweep() {
  constexpr double rate = 48000;
  auto m = defaults(module_kind::sweep);
  m[param::cut] = 2200;
  m[param::q] = 80;
  m[param::morph] = 50;
  m[param::band] = 0;
  m[param::mix] = 100;
  m[param::trim] = 0;
  CHECK(std::abs(filter_response(m, 2200, 60, rate)) < 1e-4);
  m[param::band] = 100;
  CHECK(std::abs(filter_response(m, 2200, 60, rate)) > 10);

  // raising the corner should preserve the peak and the width of
  // the original sweep. check the upper skirt as well as the null.
  m[param::cut] = 17500;
  const double peak = std::abs(filter_response(m, 17500, 60, rate));
  const double skirt = std::abs(filter_response(m, 17850, 60, rate));
  CHECK(peak > 16 && peak < 16.3);
  CHECK(skirt > .76 * peak && skirt < .79 * peak);
  m[param::band] = 0;
  CHECK(std::abs(filter_response(m, 17500, 60, rate)) < 1e-4);

  m[param::morph] = 39;
  m[param::band] = 65;
  check_complex_gain(m);

  m[param::morph] = 0;
  m[param::push] = 8;
  check_filter_ringing(m);

  filter_state state;
  std::array<float, 8192> wave{};
  // at 15 kHz no higher harmonic fits below nyquist. a large departure
  // from the sine recurrence means the resonance has folded back.
  m[param::cut] = 15000;
  m[param::q] = 80;
  m[param::push] = 0;
  constexpr double step = signal::tau * 15000 / rate;
  for (unsigned i = 0; i < wave.size(); ++i) {
    wave[i] = float(std::sin(step * i));
  }
  state.run(m, 60, rate, {wave});
  for (unsigned i = 4096; i < wave.size(); ++i) {
    CHECK(std::abs(wave[i] - 2 * std::cos(step) * wave[i - 1] + wave[i - 2]) < .001);
  }
}

void check_folded_energy(
    control_values m, double frequency = 10541, double cutoff = 16500, double resonance = 73
) {
  constexpr double rate = 48000;
  // the third harmonic and above lie outside the audible band. bound
  // their folded energy relative to the fundamental at maximum drive.
  m[param::cut] = cutoff;
  if (port(m.kind(), "push")) {
    m[param::push] = 36;
  }
  m[param::q] = resonance;
  const double step = signal::tau * frequency / rate;
  std::array<float, 8192> wave{};
  for (unsigned i = 0; i < wave.size(); ++i) {
    wave[i] = float(.85 * std::sin(step * i));
  }
  filter_state state;
  state.run(m, 60, rate, {wave});
  double residual = 0;
  double power = 0;
  for (unsigned i = 4096; i < wave.size(); ++i) {
    const double error = wave[i] - 2 * std::cos(step) * wave[i - 1] + wave[i - 2];
    residual += error * error;
    power += wave[i] * wave[i];
  }
  CHECK(power > 1 && residual < 1e-4 * power);
}

void check_drive(int type) {
  // only dc and the fundamental fit below nyquist. asymmetry can
  // create a mean under load but must leave a silent input alone.
  constexpr unsigned n = 1024;
  constexpr double step = signal::tau * 293 / n;
  auto m = defaults(module_kind::drive);
  m[param::type] = type;
  m[param::drive] = 18;

  // the transfer includes the dry path and trim. both polarities must agree
  // with the processor once the signal has settled.
  std::array<float, 17> curve{};
  drive_transfer(m, curve);
  CHECK(curve[8] == 0);
  for (const unsigned i : {7u, 9u, 14u}) {
    std::array<float, 1024> held{};
    held.fill(float(i) / 8 - 1);
    drive_state drive;
    drive.run(m, 48000, held);
    CHECK(std::abs(held.back() - curve[i]) < .005);
  }

  m[param::tone] = 13500;
  m[param::mix] = 100;
  drive_state drive;
  std::array<float, 2 * n> audio{};
  drive.run(m, 48000, audio);
  CHECK(std::ranges::all_of(audio, [](float x) { return x == 0; }));

  for (unsigned i = 0; i < audio.size(); ++i) {
    audio[i] = float(.42 * std::sin(i * step));
  }
  drive.run(m, 48000, audio);

  double power = 0, dc = 0;
  std::complex<double> fundamental{};
  for (unsigned i = 0; i < n; ++i) {
    const double sample = audio[n + i];
    power += sample * sample;
    dc += sample;
    fundamental += sample * std::polar(1., step * i);
  }
  const double folded = power - (dc * dc + 2 * std::norm(fundamental)) / n;
  CHECK(power > 1 && folded < 1e-6 * power);
}

void check_chebyshev() {
  auto m = defaults(module_kind::drive);
  m[param::type] = chebyshev_drive;
  m[param::mix] = 100;
  m[param::trim] = 0;
  m[param::drive] = 0;
  m[param::tone] = 18000;
  for (auto key : drive_harmonics) {
    m[key] = 0;
  }

  constexpr unsigned n = 2048;
  std::array<float, 5 * n> wave;
  const auto render = [&](unsigned cycles, double level) {
    for (unsigned i = 0; i < wave.size(); ++i) {
      wave[i] = float(level * std::cos(signal::tau * cycles * i / n));
    }
    drive_state drive;
    drive.run(m, 48000, wave);
    double power = 0;
    for (double sample : std::span(wave).last(n)) {
      power += sample * sample;
    }
    return 2 * power / n;
  };
  const auto component = [&](unsigned bin) {
    std::complex<double> sum{};
    for (unsigned i = 0; i < n; ++i) {
      sum += double(wave[wave.size() - n + i]) * std::polar(1., signal::tau * bin * i / n);
    }
    return sum * (2. / n);
  };

  // at unit amplitude, a single weight selects a single signed harmonic.
  unsigned order = 0;
  for (auto key : drive_harmonics) {
    ++order;
    const double sign = order % 2 ? 1 : -1;
    m[key] = 100 * sign;
    const double power = render(7, 1);
    const auto tone = component(order * 7);
    CHECK(sign * tone.real() > .7 && std::abs(std::abs(tone) - 1) < .005);
    CHECK(power - std::norm(tone) < 1e-6);
    m[key] = 0;
  }

  // pushing H8 through both plateaus leaves only four even harmonics
  // below nyquist. direct evaluation at 4x folds into the base band.
  m[param::h8] = 100;
  m[param::drive] = 12;
  const double power = render(113, .5);
  double rest = power;
  for (unsigned harmonic : {2u, 4u, 6u, 8u}) {
    rest -= std::norm(component(113 * harmonic));
  }
  CHECK(power > .1 && rest < 2e-5 * power);

  // changing weights must not turn an existing dc offset into an attack.
  drive_state drive;
  m[param::drive] = 0;
  wave.fill(.51f);
  drive.run(m, 48000, wave);
  m[param::h8] = 0;
  m[param::h2] = -100;
  wave.fill(.51f);
  drive.run(m, 48000, wave);
  CHECK(std::ranges::all_of(wave, [](float x) { return std::abs(x) < 1e-6; }));
}

void check_drive_tilt() {
  auto m = defaults(module_kind::drive);
  m[param::type] = 4;
  m[param::mix] = 100;
  m[param::drive] = 18;
  const auto level = [&](double hz, double input, double tilt) {
    drive_state drive;
    m[param::tilt] = tilt;
    std::array<float, 1920> wave{};
    for (unsigned i = 0; i < wave.size(); ++i) {
      wave[i] = float(input * std::sin(signal::tau * hz * i / 48000));
    }
    drive.run(m, 48000, wave);
    double power = 0;
    for (float x : std::span(wave).last(960)) {
      power += x * x;
    }
    return power;
  };
  // The shelves cancel at low levels. Pushing either end harder should
  // flatten that end first once we reach the bend.
  for (double hz : {100., 9000.}) {
    CHECK(std::abs(level(hz, 1e-6, 10) / level(hz, 1e-6, -10) - 1) < .0001);
  }
  CHECK(level(100, .3, -10) < .5 * level(100, .3, 10));
  CHECK(level(9000, .3, 10) < .5 * level(9000, .3, -10));
}

void check_ladder_output(module_kind kind) {
  auto m = defaults(kind);
  m[param::cut] = 2200;
  m[param::q] = 63;
  for (const double position : {-1., -.5, .4, 1.5, 2.6, 3.}) {
    m[param::poles] = position;
    check_complex_gain(m);
  }

  // keep driving both circuits through a complete sweep. the output
  // may change, but the stored charge must still agree on return.
  constexpr double rate = 48000;
  filter_state moving, fixed;
  auto reference = m;
  reference[param::poles] = 2;
  m[param::push] = reference[param::push] = 18;
  std::array<float, 1024> a{}, b{};
  for (const double tap : {2., -1., 2.75, 2.}) {
    m[param::poles] = tap;
    for (unsigned i = 0; i < a.size(); ++i) {
      a[i] = b[i] = float(.35 * std::sin(signal::tau * i * 5 / a.size()));
    }
    moving.run(m, 60, rate, {a});
    fixed.run(reference, 60, rate, {b});
    if (tap == 2.) {
      // let the two output resamplers settle after hearing different taps.
      CHECK(std::equal(a.begin() + 512, a.end(), b.begin() + 512));
    } else {
      CHECK(a != b);
    }
  }

  // changing only the pickup must not switch taps in a single sample.
  filter_state dc;
  m[param::q] = 0;
  for (unsigned i = 0; i < 8; ++i) {
    a.fill(.1f);
    dc.run(m, 60, rate, {a});
  }
  const auto start = a.back();
  CHECK(start > .01f);
  m[param::poles] = -1;
  a.fill(.1f);
  dc.run(m, 60, rate, {a});
  float last = start;
  for (const auto next : a) {
    CHECK(std::abs(next - last) < .07 * start);
    last = next;
  }
  CHECK(std::abs(last) < 1.e-5);
}

void check_ladder_bass(module_kind kind) {
  auto m = defaults(kind);
  CHECK(m.bass_focus() == 0);
  m[param::cut] = 1200;
  m[param::q] = 82;
  m[param::bass] = 100;
  const auto level = [&](double hz) { return std::abs(filter_response(m, hz, 60, 48000)); };
  const double dc = level(0);
  m[param::bass] = 0;
  const double low = level(75), ring = level(m.cut());

  // keep the full dc correction and take it off the ringing note.
  m[param::bass_focus] = 100;
  m[param::bass] = 100;
  CHECK(std::abs(level(0) - dc) < 1.e-8);
  CHECK(level(75) > 3 * low);
  CHECK(std::abs(level(m.cut()) / ring - 1) < 1.e-6);
  check_complex_gain(m);

  m[param::poles] = -1;
  CHECK(level(0) < 1.e-8);
  m[param::poles] = 3;
  CHECK(level(m.cut()) < 1.e-8);

  if (kind == module_kind::transistor) {
    m[param::poles] = 2;
    m[param::feedback] = 100;
    m[param::bass] = 0;
    const double lower = level(m.cut() / 4);
    m[param::bass] = 100;
    CHECK(std::abs(level(m.cut() / 4) / lower - 1) < 1.e-5);
  }
}

void check_ladder() {
  auto m = defaults(module_kind::ladder);
  // the fifth harmonic folds back into this passband at high drive.
  check_folded_energy(m, 10541, 9600);

  // a few samples of extra delay here would cancel a parallel dry lane.
  m[param::cut] = 16500;
  m[param::q] = 60;
  check_complex_gain(m);
  m[param::mix] = 50;
  CHECK(std::abs(filter_response(m, 5911, 60, 48000)) > .9);
}

void check_fm_images(
    const control_values& m,
    unsigned carrier,
    unsigned driver,
    double level,
    std::initializer_list<unsigned> sidebands,
    double limit
) {
  constexpr unsigned n = 2048;
  std::array<float, 2 * n> audio, modulation;
  for (unsigned i = 0; i < audio.size(); ++i) {
    const double phase = signal::tau * i / n;
    audio[i] = float(level * std::sin(carrier * phase));
    modulation[i] = float(std::sin(driver * phase));
  }

  filter_state filter;
  filter.run(m, 60, 48000, {audio}, true, modulation);
  double energy = 0;
  for (double x : std::span(audio).last(n)) {
    energy += x * x;
  }
  CHECK(energy > 1);
  for (unsigned order : sidebands) {
    const unsigned bin = (carrier + order * driver) % n;
    std::complex<double> folded{};
    for (unsigned i = 0; i < n; ++i) {
      folded += double(audio[n + i]) * std::polar(1., signal::tau * bin * i / n);
    }
    CHECK(2 * std::norm(folded) < limit * n * energy);
  }
}

void check_clipped_fm(control_values m) {
  // driving cutoff through the upper stop puts the 7th and 14th
  // sidebands near the second and fourth images. both fold into earshot.
  m[param::cut] = 9000;
  if (port(m.kind(), "push")) {
    m[param::push] = 22;
  }
  m[param::q] = 60;
  m[param::fm] = 36;
  check_fm_images(m, 173, 547, .47, {7, 14}, 1e-6);

  // a quieter carrier exposes the cutoff conversion itself. the 11th
  // sideband crosses the circuit clock and folds back to 7406 Hz.
  m[param::cut] = 3000;
  if (port(m.kind(), "push")) {
    m[param::push] = 10;
  }
  m[param::q] = 78;
  m[param::fm] = 48;
  check_fm_images(m, 379, 739, .04, {11}, 1e-5);
}

void check_svf() {
  auto m = defaults(module_kind::filter);
  check_clipped_fm(m);
  m[param::cut] = 5200;
  for (int type = 0; type <= catalog::vowel_type; ++type) {
    m[param::type] = type;
    check_complex_gain(m, true);
  }
}

void check_rise() {
  constexpr double rate = 48000;
  auto m = defaults(module_kind::rise);
  m[param::cut] = 1000;
  m[param::q] = 50;
  m[param::lift] = 24;
  check_complex_gain(m);
  check_folded_energy(m);
  check_clipped_fm(m);

  // compare gain two octaves above the resting cutoff at two levels.
  const auto gain = [&](double level) {
    std::array<float, 3072> tone;
    for (unsigned i = 0; i < tone.size(); ++i) {
      tone[i] = float(level * std::sin(signal::tau * i / 12));
    }
    filter_state state;
    state.run(m, 60, rate, {tone});
    double energy = 0;
    for (double x : std::span(tone).last(tone.size() / 2)) {
      energy += x * x;
    }
    return std::sqrt(4 * energy / tone.size()) / level;
  };
  const double quiet = gain(.004);
  const double loud = gain(.5);
  CHECK(quiet < .1 && loud > .6);
  m[param::sense] = 20;
  CHECK(std::abs(gain(.05) - loud) < .001);
  m[param::sense] = -20;
  CHECK(std::abs(gain(.5) - gain(.05)) > .001);
  m[param::lift] = 0;
  CHECK(std::abs(gain(.5) - quiet) < .001);
  check_folded_energy(m, 19000, 19000, 100);
}

void check_ring_drive(control_values m) {
  m[param::cut] = 1000;
  m[param::q] = 100;
  m[param::push] = 15;
  filter_state held;
  std::array<float, 4096> note{};
  note[0] = .02f;
  held.run(m, 60, 48000, {note});

  // push the input while it rings. after the level settles, the
  // untouched note and the quieter one should still be in phase.
  auto fixed = held;
  std::array<float, 2048> reference{}, moved{};
  fixed.run(m, 60, 48000, {reference});
  m[param::push] += 12;
  held.run(m, 60, 48000, {moved});
  CHECK(*std::max_element(moved.end() - 256, moved.end()) > .05f);
  for (unsigned i = 1536; i < moved.size(); ++i) {
    CHECK(std::abs(moved[i] - signal::gain(-12) * reference[i]) < 1e-5);
  }

  // crossing onset repeatedly must not pump a fading hit back up.
  m[param::cut] = 125;
  filter_state quiet;
  note.fill(0);
  note[0] = .02f;
  for (unsigned i = 0; i < 8; ++i) {
    m[param::q] = i % 2 ? 91 : 89;
    m[param::push] = i % 2 ? 7 : 25;
    quiet.run(m, 60, 48000, {std::span(note).subspan(i * 512, 512)});
  }
  CHECK(std::ranges::all_of(note, [](float x) { return std::abs(x) < .001f; }));
}

void check_junction() {
  auto m = defaults(module_kind::junction);
  check_filter_ringing(m);
  check_ring_drive(m);
  check_clipped_fm(m);
  for (double position : {0., 25., 50., 75., 100.}) {
    m[param::morph] = position;
    check_complex_gain(m);
    check_folded_energy(m);
  }

  // moving the injection point leaves the existing ring in phase.
  // the next hit enters by a different path.
  constexpr double rate = 48000;
  m[param::morph] = 0;
  m[param::cut] = 1000;
  m[param::q] = 100;
  filter_state low;
  std::array<float, 4096> note{};
  note.front() = .1f;
  low.run(m, 60, rate, {note});
  auto high = low;
  std::array<float, 512> a{};
  a[256] = .5f;
  auto b = a;
  low.run(m, 60, rate, {a});
  m[param::morph] = 100;
  high.run(m, 60, rate, {b});
  CHECK(std::equal(a.begin(), a.begin() + 256, b.begin()));
  float difference = 0;
  for (unsigned i = 256; i < a.size(); ++i) {
    difference = std::max(difference, std::abs(a[i] - b[i]));
  }
  CHECK(difference > .1f);

  // a sustained input loads the poles even while the driver holds the
  // cutoff one octave up. the played trace should predict the dc level.
  m[param::morph] = 0;
  m[param::fm] = 12;
  m[param::q] = 60;
  filter_state held;
  sample_block audio, driver;
  driver.fill(1);
  for (unsigned i = 0; i < 24; ++i) {
    audio.fill(.7f);
    held.peaks = {};
    held.run(m, 60, rate, {audio}, true, driver);
  }
  const auto range = held.peaks.range;
  CHECK(range.low * rate > 1000 && range.high * rate < 1900);
  CHECK(held.peaks.input > 0 && held.peaks.cells > 0);
  const auto level = std::abs(filter_response(m, 0, 60, rate, range));
  CHECK(std::abs(level * .7 - audio.back()) < 1e-4);
}

enum class filter_move { cutoff, vowel, resonance, output, cells, bias };

void check_filter_glide(module_kind kind, filter_move move = filter_move::cutoff) {
  auto m = defaults(kind);
  const bool driven = port(kind, "cells") != nullptr;
  // a 16 Hz sweep, a hot 320 Hz carrier and a bright 640 Hz driver
  // repeat together every 3000 frames. the control clock does not.
  constexpr unsigned period = 3000;
  std::array<float, 200 * quantum> audio, driver;
  for (unsigned i = 0; i < audio.size(); ++i) {
    const double phase = signal::tau * 20 * i / period;
    audio[i] = float(.5 * std::sin(phase));
    double saw = 0;
    for (unsigned h = 1; h <= 16; ++h) {
      saw += std::sin(2 * h * phase) / h;
    }
    driver[i] = float(2 * saw / signal::pi);
  }

  m[param::q] = driven ? 94 : 72;
  if (driven) {
    m[param::push] = 23;
    m[param::fm] = 18;
  }
  filter_state filter;
  for (unsigned i = 0; i < audio.size(); i += quantum) {
    const double sweep = std::sin(signal::tau * i / period);
    if (move == filter_move::vowel) {
      m[param::type] = catalog::vowel_type;
      m[param::ratio] = 3.8 * std::exp2(.91 * sweep);
      m[param::balance] = 87 * sweep;
      m[param::q] = 65 + 20 * sweep;
    }
    if (move == filter_move::output) {
      m[param::cut] = 690;
      m[param::push] = 17;
      m[param::mix] = 70 + 28 * sweep;
      m[param::trim] = -2 + 6 * std::cos(signal::tau * i / period);
    } else if (move == filter_move::cells || move == filter_move::bias) {
      // the band tap exposes steps in the difference between cells.
      m[param::cut] = 1280;
      m[param::poles] = -1;
      if (move == filter_move::cells) {
        m[param::cells] = 50 + 48 * sweep;
      } else {
        m[param::bias] = 100 * sweep;
      }
    } else if (move == filter_move::resonance) {
      m[param::q] = 55 + 42 * sweep;
      if (kind == module_kind::sweep || kind == module_kind::junction) {
        m[param::cut] = 320;
        m[param::push] = 18 + 16 * sweep;
        m[param::morph] = 50 + 49 * sweep;
        if (kind == module_kind::sweep) {
          m[param::band] = 50 + 45 * sweep;
        }
      } else if (kind == module_kind::rise) {
        m[param::cut] = 320;
        m[param::lift] = 12 + 12 * sweep;
        m[param::sense] = 24 * sweep;
      } else {
        m[param::bass] = 65 + 32 * sweep;
      }
    } else {
      m[param::cut] = driven ? 2560 * std::exp2(1.5 * sweep) : 900 * std::exp2(1.2 * sweep);
    }
    const auto input = std::span(audio).subspan(i, quantum);
    const auto fm = std::span(driver).subspan(i, driven ? quantum : 0);
    filter.run(m, 60, 48000, {input}, true, fm);
  }

  double energy = 0, residual = 0;
  for (unsigned i = audio.size() - period; i < audio.size(); ++i) {
    const double difference = audio[i] - audio[i - period];
    energy += audio[i] * audio[i];
    residual += difference * difference;
  }
  const double limit = move == filter_move::cells ? 1e-5 : 1e-4;
  CHECK(energy > 1 && residual < limit * energy);
}

void check_driven_bass(control_values m) {
  // pull back the input by 29 dB while a bass tone keeps playing.
  // the previous charge must not come through at the new makeup gain.
  m[param::q] = 100;
  m[param::cut] = 128;
  m[param::push] = 36;
  m[param::cells] = 75;
  std::array<float, 8192> audio;
  for (unsigned i = 0; i < audio.size(); ++i) {
    audio[i] = float(.8 * std::cos(signal::tau * i / 1500));
  }
  filter_state filter;
  filter.run(m, 60, 48000, {std::span(audio).first(4096)});
  m[param::push] = 7;
  auto release = std::span(audio).last(4096);
  filter.run(m, 60, 48000, {release});
  CHECK(std::ranges::all_of(release, [](float x) { return std::abs(x) < 2.5f; }));
  CHECK(*std::ranges::max_element(release.last(1200)) > .25f);
}

void check_driven_ladder(module_kind kind) {
  check_filter_glide(kind, filter_move::cells);
  auto m = defaults(kind);
  check_ring_drive(m);
  check_driven_bass(m);
  m[param::cut] = 2200;
  m[param::q] = 80;
  for (unsigned tap = 0; tap < 3; ++tap) {
    m[param::poles] = tap;
    check_complex_gain(m);
  }
  m[param::push] = 15;
  check_filter_ringing(m);

  check_folded_energy(m);
  check_folded_energy(m, 8001);
  check_folded_energy(m, 17339);
  check_clipped_fm(m);
}

void check_cascade() {
  auto m = defaults(module_kind::cascade);
  m[param::q] = 0;
  m[param::cut] = 1800;
  m[param::push] = 36;
  // the charging current limits the edge, not the final voltage.
  const auto midpoint = [&](double level, double slew) {
    m[param::cells] = slew;
    filter_state filter;
    std::array<float, 512> wave;
    wave.fill(float(level));
    filter.run(m, 60, 48000, {wave});
    CHECK(std::abs(wave.back() / level - 1) < 1e-5);
    return std::ranges::find_if(wave, [&](float x) { return x > .5 * level; }) - wave.begin();
  };
  for (unsigned tap = 0; tap < 3; ++tap) {
    m[param::poles] = tap;
    const auto quiet = midpoint(.0001, 0);
    CHECK(midpoint(.0001, 100) == quiet);
    const auto fast = midpoint(.65, 0);
    CHECK(fast > quiet && midpoint(.65, 100) > fast * 1.4);
  }
}

void check_diode() {
  auto m = defaults(module_kind::diode);
  m[param::cut] = 1600;
  m[param::q] = 0;

  // the unbuffered ladder starts losing level well below the peak.
  const auto gain = [&](double hz) { return std::abs(filter_response(m, hz, 60, 48000)); };
  CHECK(gain(400) > .35 && gain(400) < .4);
  m[param::q] = 80;
  m[param::bass] = 0;
  CHECK(gain(0) > .06 && gain(0) < .07);
  m[param::bass] = 100;
  CHECK(std::abs(gain(0) - 1) < 1e-5);

  // check both sides of onset and high-register pitch under full load.
  m[param::cut] = 8000;
  m[param::cells] = 100;
  m[param::push] = 15;
  for (double q : {89., 91., 100.}) {
    m[param::q] = q;
    filter_state filter;
    std::array<float, 8192> wave{};
    wave[0] = .1f;
    filter.run(m, 60, 48000, {wave});
    const auto tail = std::span(wave).last(1024);
    const auto peak = *std::max_element(tail.begin(), tail.end());
    CHECK(q < catalog::resonance_onset ? peak < 1e-5f : peak > .08f);
    for (unsigned i = 6; i < tail.size(); ++i) {
      CHECK(std::abs(tail[i] - tail[i - 6]) < .001f);
    }
  }
}

void check_transistor_pulse() {
  auto m = defaults(module_kind::transistor);
  m[param::cut] = 13800;
  m[param::q] = 73;
  m[param::push] = 36;
  m[param::cells] = 75;
  m[param::poles] = 2;

  // a high square wave with only two harmonics in band. the steep
  // crossings under feedback expose folds that a sine misses.
  constexpr unsigned n = 1024;
  constexpr double step = signal::tau * 131 / n;
  std::array<float, 2 * n> wave;
  for (unsigned i = 0; i < wave.size(); ++i) {
    wave[i] = float(.5 * (std::sin(step * i) + std::sin(3 * step * i) / 3));
  }
  filter_state state;
  state.run(m, 60, 44100, {wave});

  double power = 0;
  std::complex<double> first{}, third{};
  for (unsigned i = 0; i < n; ++i) {
    const double x = wave[n + i];
    power += x * x;
    first += x * std::polar(1., step * i);
    third += x * std::polar(1., 3 * step * i);
  }
  const double folded = power - 2 * (std::norm(first) + std::norm(third)) / n;
  CHECK(power > 1 && folded < 1e-6 * power);
}

void check_return() {
  auto m = defaults(module_kind::transistor);
  CHECK(m.feedback() == 0);
  m[param::cut] = 1200;
  m[param::q] = 60;
  const auto gain = [&](double hz) { return std::abs(filter_response(m, hz, 60, 48000)); };
  const double dc = gain(0), body = gain(300), high = gain(1200);

  // change the balance of the two peaks without amplifying dc.
  m[param::feedback] = 60;
  CHECK(std::abs(gain(0) - dc) < 1e-9);
  CHECK(gain(300) > 2 * body && gain(1200) < .6 * high);
  check_complex_gain(m);
  check_folded_energy(m);
  m[param::feedback] = -42;
  CHECK(gain(300) < body && gain(1200) > 2 * high);
  check_complex_gain(m);

  m[param::q] = 0;
  const auto pitch = [&] { return filter_pitches(m, 60, 48000); };
  m[param::feedback] = 90;
  CHECK(pitch().second == 300);
  CHECK(pitch().ring == 0);
  m[param::feedback] = 91;
  CHECK(pitch().ring == 300);
  m[param::feedback] = -79;
  CHECK(pitch().ring == 0);
  m[param::feedback] = -81;
  CHECK(pitch().ring == 1200);
  m[param::q] = 100;
  m[param::feedback] = 25;
  CHECK(pitch().ring == 0);

  // the same impulse excites either the tracked 1 kHz cutoff or 250 Hz.
  m[param::q] = 60;
  m[param::cut] = 500;
  m[param::key] = 100;
  m[param::push] = 15;
  for (double amount : {-100., 100.}) {
    m[param::feedback] = amount;
    const unsigned period = amount < 0 ? 48 : 192;
    CHECK(filter_pitches(m, 72, 48000).ring == 48000. / period);
    std::array<float, 12288> wave{};
    wave[0] = .1f;
    filter_state filter;
    filter.run(m, 72, 48000, {wave});
    CHECK(*std::max_element(wave.end() - 2048, wave.end()) > .1);
    for (unsigned i = 10000; i < 12000; ++i) {
      CHECK(std::abs(wave[i] - wave[i + period]) < .002);
      CHECK(std::abs(wave[i] + wave[i + period / 2]) < .002);
    }
  }

  // sleep and wake in the same block during a polarity change.
  // the new excitation must not inherit the old return's slew.
  filter_state resting, fresh;
  m[param::key] = 0;
  m[param::feedback] = 95;
  std::array<float, 512> burst{};
  burst[12] = 1;
  resting.run(m, 60, 8000, {burst}, false);
  m[param::feedback] = -100;
  sample_block block{};
  block[28] = .4f;
  auto expected = block;
  resting.run(m, 60, 8000, {block}, false);
  fresh.run(m, 60, 8000, {std::span(expected).subspan(28)}, false);
  CHECK(std::equal(block.begin() + 28, block.end(), expected.begin() + 28));
}

void check_edge_response(double load) {
  constexpr double rate = 48000;
  auto m = defaults(module_kind::edge);
  m[param::q] = 80;
  m[param::load] = load;
  for (unsigned mode = 0; mode < 2; ++mode) {
    m[param::type] = mode;
    check_complex_gain(m);
    check_filter_ringing(m);

    auto hard = m;
    hard[param::clip] = 100;
    check_folded_energy(hard);
    // a third harmonic just past nyquist falls in the halfband transition.
    check_folded_energy(hard, 8001);
    check_clipped_fm(hard);

    // a high sustained note should still be in tune at three samples per cycle.
    auto upper = m;
    upper[param::cut] = rate / 3;
    upper[param::q] = 100;
    filter_state state;
    std::array<float, 4096> wave{};
    wave[0] = .1f;
    state.run(upper, 60, rate, {wave});
    CHECK(*std::max_element(wave.end() - 64, wave.end()) > .1f);
    for (unsigned i = 2048; i < wave.size(); ++i) {
      CHECK(std::abs(wave[i] - wave[i - 3]) < .001);
    }
  }

  // loading raises the high-pass shoulder without changing its 6 dB slope.
  m[param::type] = 1;
  m[param::q] = 0;
  m[param::cut] = 2200;
  const auto gain = [&](double hz) { return std::abs(filter_response(m, hz, 60, rate)); };
  const double low = load ? 27.5 : 110;
  CHECK(std::abs(gain(2 * low) / gain(low) - 2) < .01);
  CHECK(std::abs(gain(55) / .025 - (1 + .01 * load)) < .01);
}

void check_edge_clip() {
  // moving the output tap changes the timbre without changing the loop.
  constexpr double rate = 48000;
  auto m = defaults(module_kind::edge);
  m[param::cut] = 1200;
  m[param::q] = 60;
  m[param::push] = 18;
  const auto third = [&](filter_state& state, double clip) {
    constexpr double step = signal::tau * 125 / rate;
    std::array<float, 3072> wave{};
    for (unsigned i = 0; i < wave.size(); ++i) {
      wave[i] = float(.7 * std::sin(i * step));
    }
    m[param::clip] = clip;
    state.run(m, 60, rate, {wave});
    std::complex<double> base{}, harmonic{};
    for (unsigned i = wave.size() / 2; i < wave.size(); ++i) {
      base += double(wave[i]) * std::polar(1., step * i);
      harmonic += double(wave[i]) * std::polar(1., 3 * step * i);
    }
    return std::abs(harmonic / base);
  };

  filter_state raw, limited;
  const double soft = third(raw, 0);
  CHECK(third(limited, 100) > 3 * soft);
  CHECK(raw.peaks.input == 0 && limited.peaks.cells == 0);
  CHECK(raw.peaks.cells > 0 && raw.peaks.cells == limited.peaks.input);
}

void check_edge_load() {
  constexpr double rate = 48000;
  auto m = defaults(module_kind::edge);
  m[param::type] = 1;
  m[param::cut] = 1000;
  m[param::q] = 97;
  m[param::push] = 16;
  m[param::clip] = 60;

  // excite the high-pass, then play a bass tone well below the corner.
  // the 1 kHz ring is an even harmonic, absent from the driven odd response.
  constexpr double bass = 125;
  constexpr unsigned cycle = unsigned(rate / bass);
  constexpr unsigned section = 12 * cycle;
  const auto whistle = [&](double load, double level) {
    m[param::load] = load;
    filter_state state;
    std::array<float, 3 * section> wave{};
    wave[0] = .1f;
    for (unsigned i = 0; i < section; ++i) {
      wave[section + i] = float(level * std::sin(signal::tau * bass * i / rate));
    }
    state.run(m, 60, rate, {wave});

    const auto ring = [&](unsigned end) {
      constexpr unsigned window = 5 * cycle;
      std::complex<double> value{};
      for (unsigned i = end - window; i < end; ++i) {
        value += double(wave[i]) * std::polar(1., signal::tau * m.cut() * i / rate);
      }
      return 2 * std::abs(value) / window;
    };
    const double before = ring(section);
    CHECK(before > .08 && std::abs(ring(3 * section) / before - 1) < .02);
    return ring(2 * section) / before;
  };
  CHECK(whistle(0, .4) > .6);
  CHECK(whistle(100, .2) > .6);
  CHECK(whistle(100, .4) < .05);
}

auto bias_partials(control_values m, double bias) {
  constexpr double rate = 48000;
  constexpr unsigned period = 384;
  constexpr double step = signal::tau / period;
  m[param::bias] = bias;
  filter_state state;
  std::array<float, 48 * period> wave{};
  for (unsigned i = 0; i < wave.size(); ++i) {
    wave[i] = float(.7 * std::sin(i * step));
  }
  state.run(m, 60, rate, {wave});

  std::array<std::complex<double>, 3> bins{};
  for (unsigned i = wave.size() - period; i < wave.size(); ++i) {
    for (unsigned k = 0; k < bins.size(); ++k) {
      bins[k] += double(wave[i]) * std::polar(1., step * k * i);
    }
  }
  return bins;
}

void check_transistor_bias() {
  check_filter_glide(module_kind::transistor, filter_move::bias);
  auto m = defaults(module_kind::transistor);
  m[param::cut] = 280;
  m[param::q] = 73;
  m[param::push] = 18;
  for (double v : {.1, 1., 5.}) {
    const double loss = 20 * std::log10(v / transistor_current(m, v));
    CHECK(std::abs(transistor_voltage(m, loss) - v) < 1e-10);
  }

  const auto neutral = bias_partials(m, 0);
  const auto up = bias_partials(m, 100);
  const auto down = bias_partials(m, -100);
  CHECK(std::abs(neutral[2]) < 1e-5 * std::abs(neutral[1]));
  CHECK(std::abs(up[2]) > .1 * std::abs(up[1]));
  CHECK(std::abs(up[0]) < 1e-5 * std::abs(up[1]));
  CHECK(std::abs(up[1]) > .95 * std::abs(neutral[1]));
  CHECK(std::abs(up[1] - down[1]) < 1e-5);
  CHECK(std::abs(up[2] + down[2]) < 1e-5);

  m[param::bias] = 100;
  CHECK(transistor_current(m, 0) == 0);
  CHECK(transistor_current(m, 1) < -transistor_current(m, -1));
  check_complex_gain(m);
  check_folded_energy(m, 15231);

  // the output capacitor must discharge before the bus sleeps.
  filter_state bus;
  std::array<float, 8192> wave{};
  std::fill_n(wave.begin(), 4096, .7f);
  bus.run(m, 60, 48000, {wave}, false);
  constexpr auto sleep = 4096 + unsigned(48 * resonance_tail_ms);
  CHECK(std::all_of(wave.begin() + sleep - quantum, wave.end(), [](float x) {
    return std::abs(x) < 1e-6f;
  }));

  // the skew adds an octave to a free ring. compare after ten full cycles.
  m[param::cut] = 1000;
  m[param::q] = 100;
  m[param::cells] = 100;
  m[param::push] = 15;
  filter_state state;
  wave.fill(0);
  wave[0] = .1f;
  state.run(m, 60, 48000, {wave});
  CHECK(*std::max_element(wave.end() - 512, wave.end()) > .1f);
  for (unsigned i = wave.size() - 512; i < wave.size(); ++i) {
    CHECK(std::abs(wave[i] - wave[i - 480]) < .012f);
  }
}

void check_edge_bias() {
  auto m = defaults(module_kind::edge);
  m[param::cut] = 290;
  m[param::q] = 72;
  m[param::push] = 18;
  m[param::clip] = 0;
  m[param::bias] = 100;
  check_complex_gain(m);

  // even with the direct clip tap closed, the return can create an octave.
  // reversing the rails must reverse only the even harmonics of a sine.
  const auto neutral = bias_partials(m, 0);
  CHECK(std::abs(neutral[2]) < 1e-5 * std::abs(neutral[1]));
  for (double load : {0., 100.}) {
    m[param::load] = load;
    const auto up = bias_partials(m, 100);
    const auto down = bias_partials(m, -100);
    CHECK(std::abs(up[2]) > .06 * std::abs(up[1]));
    CHECK(std::abs(up[0]) < 1e-5 * std::abs(up[1]));
    CHECK(std::abs(up[1] - down[1]) < 1e-5);
    CHECK(std::abs(up[2] + down[2]) < 1e-5);
  }

  m[param::clip] = 100;
  m[param::type] = 1;
  m[param::bias] = -100;
  check_folded_energy(m, 15231);
}

void check_edge_motion() {
  auto m = defaults(module_kind::edge);
  m[param::key] = 100;
  for (double rate : {8000., 44100., 96000., 384000.}) {
    filter_state whole, split;
    for (unsigned n = 0; n < 90; ++n) {
      m[param::type] = n % 2;
      m[param::cut] = n % 3 ? 20 : 20000;
      m[param::q] = n % 4 ? 100 : 0;
      m[param::push] = n % 5 ? 0 : 36;
      m[param::clip] = n % 7 ? 100 : 0;
      m[param::bias] = 100. * (int(n % 3) - 1);
      m[param::load] = n % 3 ? 100 : 0;
      const double key = n % 5 ? 0 : 127;
      sample_block block;
      for (unsigned i = 0; i < block.size(); ++i) {
        block[i] = float(12 * signal::sine(i * .127));
      }
      auto other = block;
      whole.run(m, key, rate, {block});
      split.run(m, key, rate, {std::span(other).first(17)});
      split.run(m, key, rate, {std::span(other).subspan(17)});
      CHECK(block == other);
      CHECK(std::ranges::all_of(block, [](float x) {
        return std::isfinite(x) && std::abs(x) < 24;
      }));
    }
  }
}

void check_filter_fm(module_kind kind) {
  auto m = defaults(kind);
  m[param::cut] = 1200;
  m[param::q] = 67;

  // a constant driver must reach the same pitch as a direct cutoff edit.
  // allow the matching halfband interpolators and the resonator to settle.
  for (double amount : {-12., 0., 12.}) {
    filter_state driven, reference;
    m[param::fm] = amount;
    auto manual = m;
    manual[param::cut] *= std::exp2(amount / 12);
    sample_block audio, other, driver, silence{};
    driver.fill(1.f);
    // compare the two pitches at the same converter phase.
    const auto reference_input =
        kind == module_kind::filter && amount != 0 ? std::span(silence) : std::span<float>{};
    for (unsigned n = 0; n < 160; ++n) {
      for (unsigned i = 0; i < quantum; ++i) {
        audio[i] = float(.11 * signal::sine((i + n * quantum) * 997. / 48000));
      }
      other = audio;
      driven.run(m, 60, 48000, {audio}, true, driver);
      reference.run(manual, 60, 48000, {other}, true, reference_input);
      if (amount == 0 || n >= 144) {
        for (unsigned i = 0; i < quantum; ++i) {
          CHECK(std::abs(audio[i] - other[i]) < 2e-5);
        }
      }
    }
  }

  // high resonance, abrupt depth changes and irregular host buffers.
  m[param::q] = 100;
  for (double rate : {8000., 48000., 192000.}) {
    filter_state full, split, right_only;
    for (unsigned n = 0; n < 120; ++n) {
      sample_block audio, right, driver;
      m[param::fm] = n % 5 ? -48 : 48;
      if (kind == module_kind::filter && n % 7 == 4) {
        m[param::fm] = 0;
      }
      if (kind == module_kind::filter && n >= 60) {
        m[param::type] = catalog::vowel_type;
        m[param::ratio] = n % 3 ? .25 : 8;
        m[param::balance] = n % 5 ? 70 : -90;
        m[param::q] = n % 4 ? 55 : 100;
      } else if (kind == module_kind::transistor) {
        m[param::feedback] = n % 3 ? -100 : 100;
        m[param::bias] = n % 4 ? 100 : -100;
      } else if (kind == module_kind::edge) {
        m[param::load] = n % 3 ? 100 : 0;
      } else if (kind == module_kind::junction) {
        m[param::morph] = n % 3 ? 100 : 0;
        m[param::push] = n % 5 ? 36 : 0;
      }
      if (port(kind, "cells") != nullptr) {
        m[param::cells] = n % 5 ? 100 : 0;
      }
      m[param::cut] = n % 2 ? 16000 : 440;
      for (unsigned i = 0; i < quantum; ++i) {
        audio[i] = float(.36 * signal::sine((i + n * quantum) * .031));
        right[i] = float(.68 * signal::sine((i + n * quantum) * .017));
        driver[i] = float(2 * signal::sine((i + n * quantum) * .221));
      }
      auto other = audio;
      auto separate = right;
      full.run(m, 60, rate, {audio, right}, true, driver);
      right_only.run(m, 60, rate, {separate}, true, driver);
      CHECK(separate == right);
      const unsigned at = n % 63 + 1;
      split.run(m, 60, rate, {std::span(other).first(at)}, true, std::span(driver).first(at));
      split.run(
          m, 60, rate, {std::span(other).subspan(at)}, true, std::span(driver).subspan(at)
      );
      for (unsigned i = 0; i < quantum; ++i) {
        CHECK(std::isfinite(right[i]) && std::abs(right[i]) < 20);
        CHECK(std::isfinite(audio[i]) && std::abs(audio[i]) < 20);
        CHECK(std::abs(other[i] - audio[i]) < 1e-6);
      }
    }
  }
}

void check_filter_reconnect(module_kind kind) {
  auto m = defaults(kind);
  m[param::cut] = 1900;
  m[param::q] = 100;
  m[param::fm] = 24;
  for (double rate : {44100., 96000.}) {
    filter_state filter;
    sample_block note{}, driver;
    note.front() = .1f;
    driver.fill(1);
    filter.run(m, 60, rate, {note}, true, driver);

    // unplug the driver mid-note. the return to cutoff spans the host split.
    sample_block tail{};
    filter.run(m, 60, rate, {std::span(tail).first(13)});
    CHECK(filter.tuning.pitch.moving());
    filter.run(m, 60, rate, {std::span(tail).subspan(13)});
    CHECK(!filter.tuning.pitch.moving());

    // a silent replacement must not replay the old modulation.
    auto reconnected = filter;
    sample_block a{}, b{};
    driver.fill(0);
    if (kind == module_kind::filter) {
      // a connected SVF crosses back to 4x, even with a quiet input.
      std::get<svf_state>(filter.circuit).modulator = {};
      filter.run(m, 60, rate, {a}, true, driver);
    } else {
      filter.run(m, 60, rate, {a});
    }
    reconnected.run(m, 60, rate, {b}, true, driver);
    CHECK(a == b);
  }
}

void check_filter_wake(module_kind kind) {
  constexpr double rate = 8000;
  constexpr unsigned wake = 13;
  auto m = defaults(kind);
  m[param::cut] = 220;
  m[param::q] = 75;
  m[param::fm] = -24;
  if (kind == module_kind::transistor) {
    m[param::feedback] = 85;
  } else if (kind == module_kind::edge) {
    m[param::load] = 80;
  }

  // let the right channel sleep while the left keeps ringing.
  filter_state pair, solo;
  sample_block left{}, right{}, driver{};
  for (unsigned n = 0; n < 10; ++n) {
    left.fill(.07f);
    right.fill(0);
    if (!n) {
      right.front() = .3f;
    }
    auto other = right;
    pair.run(m, 60, rate, {left, right}, false, driver);
    solo.run(m, 60, rate, {other}, false, driver);
  }
  CHECK(right.back() == 0);

  // the new excitation must see the current knob settings immediately
  // and read the matching driver frame, even partway through the block.
  m[param::cut] = 1800;
  m[param::q] = 96;
  right.fill(0);
  for (unsigned i = wake; i < quantum; ++i) {
    right[i] = .3f;
    driver[i] = float(signal::sine(.29 * (i - wake) + .17));
  }
  auto other = right;
  auto reference = right;
  auto boundary = right;
  auto resting = solo;
  pair.run(m, 60, rate, {left, right}, false, driver);
  solo.run(m, 60, rate, {other}, false, driver);

  const auto attack = [&](filter_state& state, sample_block& signal) {
    state.run(
        m, 60, rate, {std::span(signal).subspan(wake)}, false, std::span(driver).subspan(wake)
    );
  };
  filter_state fresh;
  attack(fresh, reference);
  attack(resting, boundary);
  CHECK(right == reference);
  CHECK(other == reference);
  CHECK(boundary == reference);
}

void check_filter_widen() {
  // widen while a previous model is fading. both histories should
  // continue exactly as if the note had started on two channels.
  auto first = defaults(module_kind::transistor);
  first[param::feedback] = 88;
  const auto next = defaults(module_kind::edge);
  const drawing_data drawing{};
  effect mono, pair;
  mono.prepare(first.kind(), 1);
  pair.prepare(first.kind(), 1);
  for (unsigned n = 0; n < 9; ++n) {
    if (n == 2) {
      for (auto* stage : {&mono, &pair}) {
        auto old = std::move(*stage);
        *stage = {};
        stage->prepare(next.kind(), 1);
        stage->change_filter(0, old, {first, drawing});
      }
    }
    if (n == 3) {
      mono.widen(0);
    }
    auto run = [&](effect& stage, bool wide) {
      stereo audio;
      for (unsigned i = 0; i < quantum; ++i) {
        const auto input = float(.17 * signal::sine((n * quantum + i) * .037));
        audio.left[i] = input;
        audio.right[i] = n < 3 ? input : -input;
      }
      std::array channels{&audio.left, &audio.right};
      const auto active = std::span(channels).first(wide ? 2 : 1);
      stage.process(
          0, {n < 2 ? first : next, drawing}, 60, 48000, {active, {}, quantum, false}
      );
      return audio;
    };
    const auto expected = run(pair, true);
    const auto actual = run(mono, n >= 3);
    CHECK(expected.left == actual.left);
    if (n >= 3) {
      CHECK(expected.right == actual.right);
    }
  }
}

void check_modes() {
  auto body = defaults(module_kind::body);
  body[param::mix] = 100;
  body[param::tune] = 375;
  body[param::damp] = 0;
  body[param::decay] = 64;
  mode_shape profile;
  profile.levels[1] = 1;
  profile.cents[1] = -1200;
  profile.lengths[1] = 2;

  const resonator_tuning tuning(body, 60);
  const auto ring = tuning.mode(profile, 1);
  CHECK(ring.frequency == 375 && ring.decay == 128);
  CHECK(tuning.mode(profile, 2).frequency == 1125);
  CHECK(tuning.mode(profile, 2).decay == 64);

  // a single 375 Hz ring has a 128-sample period. compare the same peak
  // after one nominal decay time, well below the nonlinear energy limit.
  resonator_state state;
  const auto drawing = make_drawing(profile);
  std::array<float, 128> wave{};
  wave[0] = .01f;
  state.run({body, drawing}, 60, 48000, wave);
  CHECK(state.tail_ms == 128);
  CHECK(wave[32] > .0001f && wave[96] < -.0001f);
  CHECK(std::abs(wave[64]) < 1e-7f);
  const auto peak = wave[32];
  for (unsigned i = 0; i < 48; ++i) {
    wave.fill(0);
    state.run({body, drawing}, 60, 48000, wave);
  }
  CHECK(std::abs(wave[32] / peak - .001) < .00001);

  // the same half-millisecond contact on both devices should ring equally.
  const auto strike = [&](unsigned rate) {
    resonator_state shell;
    std::array<float, 256> buffer{};
    std::fill_n(buffer.begin(), rate / 2000, .25f);
    shell.run({body, drawing}, 60, rate, buffer);
    return *std::max_element(buffer.begin(), buffer.end());
  };
  CHECK(std::abs(strike(96000) / strike(48000) - 1) < .005);
}

void check_ensemble() {
  constexpr unsigned rate = 48000;
  auto m = defaults(module_kind::chorus);
  m[param::type] = 2;
  m[param::rate] = 1.3;
  chorus voices;
  for (const double hz : {55., 880.}) {
    voices.reset();
    double direct = 0, mid = 0, side = 0;
    std::array<float, 512> left, right;
    for (unsigned tick = 0; tick < 2 * rate; tick += left.size()) {
      for (unsigned i = 0; i < left.size(); ++i) {
        left[i] = right[i] = float(signal::sine((tick + i) * hz / rate));
        direct += left[i] * left[i];
      }
      voices.run(m, rate, {left, right});
      for (unsigned i = 0; i < left.size(); ++i) {
        const double sum = .5 * (left[i] + right[i]);
        const double diff = .5 * (left[i] - right[i]);
        mid += sum * sum;
        side += diff * diff;
      }
    }
    // Keep bass centred and present, spread the higher notes.
    CHECK(mid > .55 * direct);
    CHECK(hz == 55 ? side < .01 * mid : side > .05 * mid);
    CHECK(voices.position() > 2.5 && voices.position() < 2.7);
  }
}

void check_chorus() {
  check_ensemble();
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
  voice.run(m, rate, {impulse, silent});
  for (unsigned i = 0; i < lag; ++i) {
    CHECK(impulse[i] == 0);
  }
  CHECK(impulse[lag] > .98f);
  CHECK(std::ranges::all_of(silent, [](auto x) { return x == 0; }));

  voice.reset();
  impulse.fill(0);
  voice.run(m, rate, {impulse, silent});
  CHECK(std::ranges::all_of(impulse, [](auto x) { return x == 0; }));

  // exercise both ring boundaries, sign changes in the feedback loop and
  // the full range of the moving interpolator at extreme device rates.
  for (double sr : {8000., 44100., 96000., 384000.}) {
    voice.reset();
    for (unsigned n = 0; n < 90; n++) {
      m[param::time] = n % 3 ? 20 : .5;
      m[param::depth] = n % 3 ? 8 : 0;
      m[param::type] = n % 3;
      m[param::rate] = 6;
      m[param::feedback] = n % 2 ? 75 : -75;
      for (unsigned i = 0; i < impulse.size(); ++i) {
        impulse[i] = float(signal::sine(i * .083));
      }
      voice.run(m, sr, {silent, impulse});
      CHECK(std::ranges::all_of(impulse, [](auto x) {
        return std::isfinite(x) && std::abs(x) < 8;
      }));
    }
  }
}
} // namespace

void check_effects() {
  check_silent_alignment();
  for (int type = 0; type <= port(module_kind::drive, "type")->maximum; ++type) {
    check_drive(type);
  }
  check_chebyshev();
  check_drive_tilt();

  check_modes();
  check_shared_cutoff();
  check_svf();
  check_sweep();
  check_clipped_fm(defaults(module_kind::sweep));
  for (const auto kind :
       {module_kind::ladder,
        module_kind::transistor,
        module_kind::diode,
        module_kind::cascade}) {
    check_ladder_output(kind);
    check_ladder_bass(kind);
  }
  check_ladder();
  check_clipped_fm(defaults(module_kind::ladder));
  check_driven_ladder(module_kind::transistor);
  check_driven_ladder(module_kind::diode);
  check_driven_ladder(module_kind::cascade);
  check_cascade();
  check_diode();
  check_transistor_pulse();
  check_transistor_bias();
  check_return();
  check_edge_response(0);
  check_edge_response(100);
  check_edge_clip();
  check_edge_load();
  check_edge_bias();
  check_edge_motion();
  check_junction();
  check_rise();
  check_filter_glide(module_kind::filter, filter_move::vowel);
  check_filter_glide(module_kind::junction, filter_move::output);
  for (auto kind :
       {module_kind::ladder,
        module_kind::transistor,
        module_kind::diode,
        module_kind::cascade,
        module_kind::sweep,
        module_kind::junction,
        module_kind::rise}) {
    check_filter_glide(kind, filter_move::resonance);
  }
  for (auto kind :
       {module_kind::filter,
        module_kind::ladder,
        module_kind::transistor,
        module_kind::diode,
        module_kind::cascade,
        module_kind::sweep,
        module_kind::junction,
        module_kind::edge,
        module_kind::rise}) {
    check_filter_glide(kind);
    check_filter_fm(kind);
    check_filter_reconnect(kind);
  }
  for (auto kind :
       {module_kind::transistor,
        module_kind::diode,
        module_kind::cascade,
        module_kind::edge,
        module_kind::sweep,
        module_kind::junction,
        module_kind::rise}) {
    check_filter_wake(kind);
  }
  check_filter_widen();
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
  filter.run(original, 60, sample_rate, {block});

  filter_change swap{filter, original};
  filter_state ladder;
  for (int step = 0; step < 7; ++step) {
    block.fill(.317f);
    auto before = block;
    auto old = block;
    filter.run(original, 60, sample_rate, {old});
    ladder.run(next, 60, sample_rate, {block});
    const auto fresh = block;
    swap.apply({before}, {block}, 60, sample_rate);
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
      state.run(next, 60, rate, {block});
      const auto& [a, b, c, d] = std::get<ladder_state>(state.circuit).sides[0].circuit.state;
      CHECK(std::isfinite(a) && std::isfinite(b));
      CHECK(std::isfinite(c) && std::isfinite(d));
      for (float x : block) {
        CHECK(std::isfinite(x) && std::abs(x) < 300);
      }
    }

    next[param::cut] = 500;
    next[param::q] = 60;
    for (unsigned i = 0; i < rate; i += block.size()) {
      block.fill(0);
      state.run(next, 64, rate, {block});
    }
    CHECK(std::abs(block.back()) < .00001);
  }

  resonator_state z;
  const auto shape = make_drawing(mode_shape{{1, .82, .63, .56, .47, .39, .3, .23}});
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
