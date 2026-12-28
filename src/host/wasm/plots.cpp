#include "host/wasm/export.hpp"
#include "host/wasm/waveform.hpp"
#include "knf/dsp/contour.hpp"
#include "knf/dsp/effects/delay.hpp"
#include "knf/dsp/effects/effect.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/dsp/sources/spectrum.hpp"
#include "knf/player/timeline.hpp"

// the editor instantiates the same binary with private memory. inspecting
// a different sound cannot retune a live voice or advance its playhead.
namespace knf::host::plots {
namespace {

std::array<double, limits::ports> input;
std::array<double, 3> result;
waveform wave;
harmonic_frames frames;
mode_shape modes;
std::array<wavetable::point, limits::frames> cycles;
std::vector<float> period_samples;
dsp::harmonic_state harmonics;
contour_shape line;
control_values movement;

control_values read(module_kind kind) noexcept {
  control_values values(kind);
  unsigned i = 0;
  for (const auto& port : ports(kind)) {
    values[port.field] = input[i++];
  }
  return values;
}

module_spec oscillator(module_kind kind, unsigned slot, unsigned count) {
  module_spec node(kind);
  node.base = read(kind);
  if (kind == module_kind::wave) {
    node.drawing = make_drawing(frames);
  }
  if (kind == module_kind::table && count <= cycles.size()) {
    // the moving trace usually changes controls on a static set of cycles.
    static std::array<drawing_data, limits::chain> previous;
    auto& cache = previous[slot];
    const auto* old = std::get_if<drawing_ptr<wavetable>>(&cache);
    cache = make_drawing(wavetable({cycles.data(), count}, old ? old->get() : nullptr));
    node.drawing = cache;
  }
  return node;
}

} // namespace

double* parameters() KNF_EXPORT(parameters) {
  return input.data();
}

double frequency(double key) KNF_EXPORT(hz) {
  return signal::hz(key);
}

double gain(double db) KNF_EXPORT(gain) {
  return signal::gain(db);
}

double sine(double phase) KNF_EXPORT(sine) {
  return signal::sine(phase);
}

double fraction(double phase) KNF_EXPORT(frac) {
  return signal::fraction(phase);
}

double protection(double value) KNF_EXPORT(protect) {
  return signal::protect(value);
}

double touch(double velocity, double curve, double floor_percent) KNF_EXPORT(touch) {
  return signal::touch(velocity, curve, floor_percent);
}

double step_time(double bpm) KNF_EXPORT(step_time) {
  return player::tempo{bpm}.seconds();
}

double onset(double bpm, double swing, unsigned position, double offset) KNF_EXPORT(onset) {
  return player::tempo{bpm}.onset(position, swing, offset);
}

double combination() KNF_EXPORT(combination) {
  return signal::combine(read(module_kind::combine));
}

double period(double bpm) KNF_EXPORT(period) {
  return player::tempo{bpm}.period(read(module_kind::lfo));
}

double gate_length(
    double length, bool release, double held, double onset, double duration
) KNF_EXPORT(gate_length) {
  return signal::gate_length(length, release, held, onset, duration * .01);
}

double envelope(double t, double gate) KNF_EXPORT(envelope) {
  const auto m = read(module_kind::env);
  return signal::envelope(m, gate)(t);
}

double contour_position(double travel, double start, unsigned mode) KNF_EXPORT(
    contour_position
) {
  return signal::contour_position(travel, start, contour_mode(mode));
}

void contour_start(unsigned loop) KNF_EXPORT(contour_start) {
  movement = read(module_kind::contour);
  line.loop = loop;
  line.held.clear();
  line.release.clear();
}

void contour_point(bool release, double at, double level, double bend) KNF_EXPORT(
    contour_point
) {
  auto& points = release ? line.release : line.held;
  if (points.size() < limits::frames) {
    points.push_back({at, level, bend});
  }
}

double contour_level(double held, double release) KNF_EXPORT(contour_level) {
  if (line.held.size() < 2 || line.loop >= line.held.size() - 1 || line.release.empty()) {
    return 0;
  }
  return signal::contour(movement, line, held, release);
}

double lfo(double phase) KNF_EXPORT(lfo) {
  return signal::lfo(read(module_kind::lfo), phase);
}

double map_value(double x) KNF_EXPORT(map_value) {
  return signal::map_value(read(module_kind::map), x);
}

double response(double x, double via, bool bipolar) KNF_EXPORT(response) {
  return signal::response(read(module_kind::route), x, via, bipolar);
}

double modulate(unsigned kind, unsigned index, double base, double amount) KNF_EXPORT(
    modulate
) {
  if (kind >= unsigned(module_kind::count)) {
    return base;
  }
  const auto fields = ports(module_kind(kind));
  if (index >= fields.size()) {
    return base;
  }
  return signal::modulate(fields[index], base, amount);
}

double zone(int key, int velocity) KNF_EXPORT(zone) {
  return signal::zone(read(module_kind::part), key, velocity);
}

double cutoff(double key, double rate) KNF_EXPORT(cutoff) {
  return dsp::cutoff(read(module_kind::filter), key, rate);
}

const double* transfer(unsigned kind, double freq, double key, double rate) KNF_EXPORT(
    transfer
) {
  const auto k = module_kind(kind);
  if (!is_filter(k)) {
    return nullptr;
  }
  const auto z = dsp::filter_response(read(k), freq, key, rate);
  result[0] = z.real();
  result[1] = z.imag();
  return result.data();
}

const double* unison(unsigned kind, double cursor) KNF_EXPORT(unison) {
  if (kind >= unsigned(module_kind::count) || !is_oscillator(module_kind(kind))) {
    return nullptr;
  }
  const dsp::unison_layout layout(read(module_kind(kind)), cursor);
  static std::array<double, 1 + 3 * limits::unison> view;
  view[0] = layout.count;
  unsigned next = 1;
  for (unsigned slot = layout.first(); slot < layout.end(); ++slot) {
    const auto pos = layout.placement(slot);
    view[next++] = pos.cents;
    view[next++] = pos.phase;
    view[next++] = pos.pan;
  }
  return view.data();
}

double unison_spacing(double distance, double tuning) KNF_EXPORT(unison_spacing) {
  return dsp::unison_layout::spacing_for(distance, tuning);
}

const double* chorus(double phase) KNF_EXPORT(chorus) {
  const auto values = read(module_kind::chorus);
  const dsp::chorus_sweep sweep(values);
  static std::array<double, 2 + 4 * dsp::chorus_sweep::voices> view;
  const unsigned count = values.type() ? dsp::chorus_sweep::voices : 1;
  view[0] = count;
  view[1] = dsp::chorus_sweep::longest;
  for (unsigned i = 0; i < count; ++i) {
    const double start = sweep.start(i);
    view[2 + i * 4] = start;
    view[3 + i * 4] = start + 2 * sweep.depth;
    view[4 + i * 4] = sweep.delay(i, phase, false);
    view[5 + i * 4] = sweep.delay(i, phase, true);
  }
  return view.data();
}

const double* room(double rate) KNF_EXPORT(room) {
  const dsp::room_response response(read(module_kind::room), rate);
  static std::array<double, 3 + dsp::room_response::paths> view;
  view[0] = response.flight.size();
  view[1] = response.decay;
  view[2] = response.treble;
  for (unsigned i = 0; i < response.flight.size(); ++i) {
    view[i + 3] = 1000. * (response.lead + response.flight[i]) / rate;
  }
  return view.data();
}

const double* echo(double bpm) KNF_EXPORT(echo) {
  const dsp::delay_taps taps(read(module_kind::echo), bpm);
  result = {taps.left, taps.right, taps.feedback};
  return result.data();
}

double drive(int type, double value) KNF_EXPORT(drive) {
  return dsp::saturate(type, value);
}

double* mode_input(unsigned axis) KNF_EXPORT(mode_input) {
  switch (axis) {
  case 0:
    return modes.levels.data();
  case 1:
    return modes.cents.data();
  case 2:
    return modes.lengths.data();
  default:
    return nullptr;
  }
}

const double* resonances(double key) KNF_EXPORT(resonances) {
  const dsp::resonator_tuning tuning(read(module_kind::body), key);
  static std::array<double, 3 * limits::modes> view;
  for (unsigned i = 0; i < limits::modes; ++i) {
    const auto mode = tuning.mode(modes, i);
    view[3 * i] = mode.frequency;
    view[3 * i + 1] = mode.decay;
    view[3 * i + 2] = mode.level;
  }
  return view.data();
}

double* frame(unsigned index) KNF_EXPORT(frame) {
  return frames.at(index).data();
}

const double* levels() KNF_EXPORT(levels) {
  harmonics.update(read(module_kind::wave), frames, limits::harmonics);
  return harmonics.levels.data();
}

double ratio(unsigned index, double offset, bool selected) KNF_EXPORT(partial_ratio) {
  return dsp::partial_ratio(read(module_kind::bank), index, offset, selected);
}

const double* interpolate(
    double a, double phase_a, double b, double phase_b, double t
) KNF_EXPORT(blend) {
  const auto [real, imag] = dsp::blend(a, phase_a, b, phase_b, t);
  result[0] = real;
  result[1] = imag;
  return result.data();
}

unsigned wave_size() KNF_EXPORT(wave_size) {
  return wave.samples.size();
}

float* period_input(unsigned count) KNF_EXPORT(period_input) {
  if (count < 3 || count > limits::max_rate * limits::recording_seconds) {
    return nullptr;
  }
  period_samples.resize(count);
  return period_samples.data();
}

const float* sampled_cycle() KNF_EXPORT(sampled_cycle) {
  cycles.front().samples = wavetable::from_period(period_samples);
  return cycles.front().samples.data();
}

float* wave_cycle(unsigned index, double at) KNF_EXPORT(wave_cycle) {
  if (index >= cycles.size()) {
    return nullptr;
  }
  cycles[index].at = at;
  return cycles[index].samples.data();
}

bool wave_input(
    unsigned index, node_id target, node_id follows, unsigned kind, unsigned rows
) KNF_EXPORT(wave_input) {
  if (kind >= unsigned(module_kind::count) || target > limits::chain ||
      index >= limits::chain - 1) {
    return false;
  }
  return wave.input(index, target, follows, oscillator(module_kind(kind), index + 1, rows));
}

double wave_pitch() KNF_EXPORT(wave_pitch) {
  return wave.frequency;
}

const float* trace(
    unsigned kind,
    node_id follows,
    double rate,
    unsigned count,
    double hz,
    double duration,
    unsigned rows
) KNF_EXPORT(waveform) {
  if (kind >= unsigned(module_kind::count)) {
    return nullptr;
  }
  return wave.render(
      oscillator(module_kind(kind), 0, rows), follows, count, rate, hz, duration * .01
  );
}

} // namespace knf::host::plots
