#include "check.hpp"
#include "knf/dsp/sources/source.hpp"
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

void exercise(module_kind kind, const drawing_data& drawing) {
  source_state a, b;
  a.reset(kind);
  b.reset(kind);
  const auto m = defaults(kind);
  const module_view model{kind, m, drawing};

  source_output first{}, second{};
  double total = 0;
  for (unsigned i = 0; i < 8; ++i) {
    render_slice t{48000, 261.625, i * quantum * 1000. / 48000, quantum};
    a.render(model, t, nullptr, first);
    b.render(model, t, nullptr, second);
    CHECK(first.audio == second.audio);
    total += power(first.audio);
  }
  CHECK(std::isfinite(total) && total > 0);
}

void check_noise_grains() {
  noise_source block, individual;
  auto settings = defaults(module_kind::noise);
  sample_block whole{}, single{};

  // changing color or spacing does not restart a grain already in progress.
  for (unsigned pass = 0; pass < 9; ++pass) {
    settings.color = pass % 4;
    settings.grain = (17 * pass) % 101;
    const unsigned frames = quantum - pass;
    block.render(settings, {48000, 440, 0, frames}, whole);
    for (unsigned i = 0; i < frames; ++i) {
      individual.render(settings, {48000, 440, 0, 1}, single);
      CHECK(whole[i] == single[0]);
    }
    CHECK(block.random.bits == individual.random.bits);
  }
}

void check_harmonic_blocks() {
  harmonic_frames levels{};
  for (unsigned i = 0; i < limits::harmonics; ++i) {
    levels[0][i] = .7 / (i + 1);
    levels[1][i] = i % 2 ? .1 : .2;
  }
  const drawing_data shape = levels;
  auto values = defaults(module_kind::wave);
  values.morph = 37;
  values.phase = 10;
  values.width = 24;
  values.split = 8;
  const module_view model{module_kind::wave, values, shape};

  source_input input{};
  for (unsigned i = 0; i < quantum; ++i) {
    input.phase[i] = float(.02 * i);
    input.frequency[i] = i % 3 ? .014f : -.025f;
    input.ring[i] = float(1 - .025 * i);
    input.sync[i] = i % 11 ? 0 : .75f;
  }
  source_state block, individual;
  block.reset(model.kind);
  individual.reset(model.kind);

  source_output a{}, b{};
  constexpr unsigned length = quantum - 1;
  block.render(model, {48000, 950, 0, length}, &input, a);

  for (unsigned i = 0; i < length; ++i) {
    source_input single{};
    single.phase[0] = input.phase[i];
    single.frequency[0] = input.frequency[i];
    single.ring[0] = input.ring[i];
    single.sync[0] = input.sync[i];
    individual.render(model, {48000, 950, 0, 1}, &single, b);
    CHECK(a.audio[i] == b.audio[0]);
    CHECK(a.upper[i] == b.upper[0]);
    CHECK(a.wrap[i] == b.wrap[0]);
  }

  CHECK(power(a.upper) > 0);
  CHECK(block.oscillator.phase == individual.oscillator.phase);
  CHECK(block.oscillator.side == individual.oscillator.side);
}
} // namespace

void check_sources() {
  check_noise_grains();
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

  exercise(module_kind::osc, {});
  exercise(module_kind::pulse, {});
  exercise(module_kind::noise, {});
  exercise(module_kind::wave, h);
  exercise(module_kind::field, noise);
  exercise(module_kind::bank, bank);
  exercise(module_kind::take, data);

  source_input modulation{};
  render_slice slice{48000, 997, 0, quantum};
  auto m = defaults(module_kind::osc);
  m.level = 0;
  source_state op;
  op.reset(module_kind::osc);
  source_output from{}, to{};
  const drawing_data empty;
  const module_view modulator{module_kind::osc, m, empty};
  op.render(modulator, slice, nullptr, from);
  sample_block dry{}, send{};
  op.mix(modulator, slice, from, dry, send);
  CHECK(power(dry) == 0);

  std::array<sample_block, 4> shapes{};
  for (unsigned i = 0; i < shapes.size(); ++i) {
    modulation.clear(quantum);
    m.link = i;
    modulation.add(from, m, slice);
    source_state carrier;
    carrier.reset(module_kind::osc);
    carrier.render({module_kind::osc, defaults(module_kind::osc), {}}, slice, &modulation, to);
    CHECK(power(to.audio) > 0);
    for (unsigned j = 0; j < i; ++j) {
      CHECK(to.audio != shapes[j]);
    }
    shapes[i] = to.audio;
  }
}
