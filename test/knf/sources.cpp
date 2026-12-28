#include "check.hpp"
#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/patch/cycle_kernel.hpp"
#include <algorithm>
#include <cmath>

using namespace knf;
using namespace knf::dsp;

namespace {
double power(const sample_block& b) {
  double p = 0;
  for (double x : b) {
    p += x * x;
  }
  return p;
}

void check_cycle_interpolation() {
  // sweep every fractional offset, including the last interval before wrap.
  constexpr double rate = signal::tau / 16;
  std::array<float, 8> samples;
  for (unsigned i = 0; i < samples.size(); ++i) {
    samples[i] = float(std::sin(rate * i));
  }
  for (unsigned i = 0; i < 4096; ++i) {
    const double t = i / 4096.;
    const auto value = cycle_kernel(t)(samples.data());
    CHECK(std::abs(value - std::sin(rate * (3 + t))) < 1e-6);
  }
}

void exercise(module_kind kind, const drawing_data& drawing) {
  source_voices voices;
  voices.prepare(kind);
  const auto m = defaults(kind);
  const module_view model{m, drawing};

  constexpr unsigned other = limits::voices - 1;
  source_output first{}, second{};
  sample_block attack;
  double total = 0;
  for (unsigned i = 0; i < 8; ++i) {
    render_slice t{48000, 261.625, i * quantum * 1000. / 48000, quantum};
    voices.render(0, model, t, nullptr, first);
    voices.render(other, model, t, nullptr, second);
    CHECK(first.audio == second.audio);
    if (!i) {
      attack = first.audio;
    }
    total += power(first.audio);
  }

  source_voices next;
  next.prepare(kind);
  next.inherit(0, voices);
  next.split(other, voices, kind);

  const render_slice t{48000, 261.625, 8 * quantum * 1000. / 48000, quantum};
  voices.render(0, model, t, nullptr, first);
  next.render(0, model, t, nullptr, second);
  CHECK(first.audio == second.audio);
  CHECK(voices.cursor(0) == next.cursor(0));
  if (is_oscillator(kind) || kind == module_kind::bank) {
    next.render(other, model, t, nullptr, second);
    CHECK(first.audio == second.audio);
  }

  next.reset(0);
  CHECK(next.cursor(0) < 0);
  next.render(0, model, {48000, 261.625, 0, quantum}, nullptr, first);
  CHECK(first.audio == attack);
  CHECK(std::isfinite(total) && total > 0);
}

void check_oscillator_spectrum() {
  // choose a pitch that visits the whole cycle before repeating. only
  // four harmonics fit below nyquist and any other bin is an alias.
  constexpr unsigned size = 2048;
  constexpr unsigned cycles = 211;
  constexpr double frequency = 48000. * cycles / size;
  auto m = defaults(module_kind::osc);
  m[param::width] = 0;
  source_output output{};
  const drawing_data empty;

  for (double shape = 0; shape <= 4; shape += .25) {
    m[param::shape] = shape;
    for (double skew : {0., 30., 50., 100.}) {
      m[param::skew] = skew;
      oscillator_state osc;
      double mean = 0, power = 0;
      std::array<double, 4> real{}, imag{};
      for (unsigned i = 0; i < size; ++i) {
        if (i % quantum == 0) {
          osc.render({m, empty}, nullptr, {48000., frequency, 0, quantum}, nullptr, output);
        }
        const double sample = output.audio[i % quantum];
        mean += sample;
        power += sample * sample;
        for (unsigned n = 0; n < real.size(); ++n) {
          const double phase = signal::tau * (n + 1) * i * cycles / size;
          real[n] += sample * std::cos(phase);
          imag[n] += sample * std::sin(phase);
        }
      }

      double wanted = 0;
      for (unsigned n = 0; n < real.size(); ++n) {
        wanted += 2 * (real[n] * real[n] + imag[n] * imag[n]) / size;
      }
      CHECK(power > 1);
      CHECK(std::hypot(real[0], imag[0]) > .06 * size);
      CHECK(std::abs(mean / size) < 1e-5);
      CHECK(power - wanted < power * 1e-6);
    }
  }
}

void check_noise_grains() {
  noise_source block, individual;
  auto settings = defaults(module_kind::noise);
  sample_block whole{}, single{};

  // changing color or spacing does not restart a grain already in progress.
  for (unsigned pass = 0; pass < 9; ++pass) {
    settings[param::color] = pass % 4;
    settings[param::grain] = (17 * pass) % 101;
    const unsigned frames = quantum - pass;
    block.render(settings, {48000, 440, 0, frames}, whole);
    for (unsigned i = 0; i < frames; ++i) {
      individual.render(settings, {48000, 440, 0, 1}, single);
      CHECK(whole[i] == single[0]);
    }
    CHECK(block.random.bits == individual.random.bits);
  }
}

void check_noise_clock() {
  auto settings = defaults(module_kind::noise);
  sample_block audio{};
  const auto ten_ms = [&](double rate) {
    noise_source voice;
    unsigned frames = unsigned(rate / 100);
    while (frames) {
      const unsigned n = std::min(quantum, frames);
      voice.render(settings, {rate, 440, 0, n}, audio);
      frames -= n;
    }
    return voice;
  };

  for (double grain : {0., 56.}) {
    settings[param::grain] = grain;
    for (unsigned color = 0; color < 4; ++color) {
      settings[param::color] = color;
      const auto reference = ten_ms(48000);
      for (double rate : {8000., 44100., 96000., 384000.}) {
        const auto voice = ten_ms(rate);
        CHECK(voice.random.bits == reference.random.bits);
        CHECK(voice.held == reference.held);
        CHECK(voice.ticks / rate == reference.ticks / 48000);
        CHECK(std::isfinite(voice.last));
      }
    }
  }
}

void check_harmonic_blocks() {
  harmonic_frames levels{};
  for (unsigned i = 0; i < limits::harmonics; ++i) {
    levels[0][i] = .7 / (i + 1);
    levels[1][i] = i % 2 ? .1 : .2;
  }
  const auto shape = make_drawing(levels);
  auto values = defaults(module_kind::wave);
  values[param::morph] = 37;
  values[param::phase] = 10;
  values[param::width] = 24;
  values[param::split] = 8;
  const module_view model{values, shape};

  source_input input{};
  for (unsigned i = 0; i < quantum; ++i) {
    input.phase[i] = float(.02 * i);
    input.frequency[i] = i % 3 ? .014f : -.025f;
    input.ring[i] = float(1 - .025 * i);
    input.sync[i] = i % 11 ? 0 : .75f;
  }
  oscillator_state block, individual;
  harmonic_state combined, separate;

  source_output a{}, b{};
  constexpr unsigned length = quantum - 1;
  block.render(model, &combined, {48000, 950, 0, length}, &input, a);

  for (unsigned i = 0; i < length; ++i) {
    source_input single{};
    single.phase[0] = input.phase[i];
    single.frequency[0] = input.frequency[i];
    single.ring[0] = input.ring[i];
    single.sync[0] = input.sync[i];
    individual.render(model, &separate, {48000, 950, 0, 1}, &single, b);
    CHECK(a.audio[i] == b.audio[0]);
    CHECK(a.detail[i] == b.detail[0]);
    CHECK(a.wrap[i] == b.wrap[0]);
  }

  CHECK(power(a.detail) > 0);
  CHECK(block.phase == individual.phase);
  CHECK(block.side == individual.side);
}
} // namespace

void check_sources() {
  check_oscillator_spectrum();
  check_noise_grains();
  check_noise_clock();
  check_cycle_interpolation();
  check_harmonic_blocks();

  harmonic_frames h{};
  h[0][0] = 1;
  h[1][4] = 1;

  noise_field noise;
  noise.frames.resize(2);
  noise.frames[0].bands.fill(.4);
  noise.frames[1].at = 1;
  noise.frames[1].bands.fill(.9);

  partial_bank bank{{{0, {1, .2}, {0, -.08}}, {1, {.7, .9}, {.3, .4}}}, {0, 9}, {0, 1}};
  auto data = std::make_shared<recording>();
  data->id = 1;
  data->rate = 48000;
  data->audio.resize(1024);
  data->audio[43] = .3f;
  data->audio[164] = .8f;

  std::array<wavetable::point, 2> waves{};
  waves[1].at = 1;
  for (unsigned i = 0; i < waves[0].samples.size(); ++i) {
    waves[0].samples[i] = i < waves[0].samples.size() / 2 ? .5f : -.5f;
  }
  const wavetable original(waves);
  waves[1].samples[30] = 1;
  const wavetable edited(waves, &original);
  CHECK(edited.size() == 2 && original.size() == 2);
  CHECK(
      edited.at(0).first == original.at(0).first && edited.at(1).first != original.at(1).first
  );

  exercise(module_kind::osc, {});
  exercise(module_kind::table, make_drawing(edited));
  exercise(module_kind::pulse, {});
  exercise(module_kind::noise, {});
  exercise(module_kind::wave, make_drawing(h));
  exercise(module_kind::field, make_drawing(noise));
  exercise(module_kind::bank, make_drawing(bank));
  exercise(module_kind::take, data);

  source_input modulation{};
  render_slice slice{48000, 997, 0, quantum};
  auto m = defaults(module_kind::osc);
  m[param::level] = 0;
  source_voices op;
  op.prepare(module_kind::osc);
  source_output from{}, to{};
  const drawing_data empty;
  const module_view modulator{m, empty};
  op.render(0, modulator, slice, nullptr, from);
  source_mix bus{};
  op.mix(0, modulator, slice, from, bus, nullptr);
  CHECK(power(bus.dry) == 0);

  // a stereo contribution can enter after a mono one. keep both sends
  // and the isolated high band independently audible.
  source_mix second{};
  bus.dry.fill(.125f);
  bus.send.fill(-.125f);
  bus.tap.fill(.3f);
  second.duplicate(bus, quantum, true);
  CHECK(second.tap == bus.tap);
  auto wave = defaults(module_kind::wave);
  wave[param::high] = 50;
  wave[param::level] = 100;
  source_output stereo{};
  stereo.stereo = true;
  stereo.audio.fill(.5f);
  stereo.side.fill(.125f);
  stereo.detail.fill(.25f);
  stereo.detail_side.fill(-.25f);
  source_voices stack;
  stack.prepare(module_kind::wave);
  stack.mix(0, {wave, empty}, slice, stereo, bus, &second);
  stereo.monitor_detail = true;
  bus.listen(stereo, quantum, 1);
  second.listen(stereo, quantum, -1);
  for (unsigned i = 0; i < quantum; ++i) {
    CHECK(bus.dry[i] == .75f && second.dry[i] == .5f);
    CHECK(bus.send[i] == -.125f && second.send[i] == .125f);
    CHECK(bus.tap[i] == 0 && second.tap[i] == .5f);
  }

  std::array<sample_block, 4> shapes{};
  for (unsigned i = 0; i < shapes.size(); ++i) {
    modulation.clear(quantum);
    m[param::link] = i;
    modulation.add(from, m, slice);
    source_voices carrier;
    carrier.prepare(module_kind::osc);
    carrier.render(0, {defaults(module_kind::osc), {}}, slice, &modulation, to);
    CHECK(power(to.audio) > 0);
    for (unsigned j = 0; j < i; ++j) {
      CHECK(to.audio != shapes[j]);
    }
    shapes[i] = to.audio;
  }
}
