#include "document/document.hpp"
#include "host/wasm/export.hpp"
#include "host/wasm/waveform.hpp"
#include "knf/dsp/air.hpp"
#include "knf/dsp/contour.hpp"
#include "knf/dsp/effects/chorus.hpp"
#include "knf/dsp/effects/comb.hpp"
#include "knf/dsp/effects/compressor.hpp"
#include "knf/dsp/effects/convolver.hpp"
#include "knf/dsp/effects/delay.hpp"
#include "knf/dsp/effects/diffuser.hpp"
#include "knf/dsp/effects/divider.hpp"
#include "knf/dsp/effects/drive.hpp"
#include "knf/dsp/effects/effect.hpp"
#include "knf/dsp/effects/eq.hpp"
#include "knf/dsp/effects/filter.hpp"
#include "knf/dsp/effects/harmonic_split.hpp"
#include "knf/dsp/effects/imprint.hpp"
#include "knf/dsp/effects/mesh.hpp"
#include "knf/dsp/effects/phase_match.hpp"
#include "knf/dsp/effects/phaser.hpp"
#include "knf/dsp/effects/resonator.hpp"
#include "knf/dsp/effects/room.hpp"
#include "knf/dsp/effects/shifter.hpp"
#include "knf/dsp/effects/snare.hpp"
#include "knf/dsp/effects/string.hpp"
#include "knf/dsp/effects/trails.hpp"
#include "knf/dsp/effects/transistor.hpp"
#include "knf/dsp/follower.hpp"
#include "knf/dsp/peak.hpp"
#include "knf/dsp/sources/bow.hpp"
#include "knf/dsp/sources/classic.hpp"
#include "knf/dsp/sources/dust.hpp"
#include "knf/dsp/sources/field_surface.hpp"
#include "knf/dsp/sources/formant.hpp"
#include "knf/dsp/sources/orbit.hpp"
#include "knf/dsp/sources/partial_region.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/dsp/sources/table.hpp"
#include "knf/dsp/spectrum.hpp"
#include "knf/patch/table/spectrum.hpp"
#include "knf/player/modulation.hpp"
#include "knf/player/repeat.hpp"
#include "knf/player/timeline.hpp"
#include <algorithm>

// the editor instantiates the same binary with private memory. inspecting
// a different sound cannot retune a live voice or advance its playhead.
namespace knf::host::plots {
namespace {

std::array<double, limits::ports> input;
std::array<double, 5> result;
waveform wave;
std::array<drawing_data, limits::chain> materials;
harmonic_frames frames;
mode_shape modes;
// each unison member can sample two positions, each between two rows
// and two frames. shared neighbours only travel across the bridge once.
std::array<wavetable::point, 8 * limits::unison> cycles;
std::array<wavetable::row, 4 * limits::unison> rows;
table_mode blend;
table_group selected;
std::vector<float> cut;
table::coefficients bins;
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

// two visible carriers both occupy slot zero in their own traces. cache
// by module and compare the actual drawing even when the id matches.
drawing_data table_for(node_id id, std::span<const wavetable::row> input) {
  struct entry {
    node_id id{};
    drawing_data drawing;
  };

  static std::array<entry, limits::chain> recent;
  auto at = std::ranges::find(recent, id, &entry::id);
  if (at == recent.end()) {
    at = recent.end() - 1;
    at->id = id;
    at->drawing = {};
  }
  std::rotate(recent.begin(), at, at + 1);

  auto& current = recent.front().drawing;
  const auto* saved = std::get_if<drawing_ptr<wavetable>>(&current);
  const auto* previous = saved ? saved->get() : nullptr;
  if (!previous || !previous->matches(input, blend, selected)) {
    current = make_drawing(wavetable(input, blend, previous, selected));
  }
  return current;
}

contact_pattern read_contacts(unsigned count);

module_spec wave_source(module_kind kind, node_id id, unsigned count) {
  module_spec node(kind);
  node.base = read(kind);
  if ((kind == module_kind::bank || kind == module_kind::field || kind == module_kind::take) &&
      count < materials.size()) {
    node.drawing = materials[count];
  }
  if (kind == module_kind::contact && count && count <= limits::contacts) {
    node.drawing = make_drawing(read_contacts(count));
  }
  if (kind == module_kind::wave) {
    node.drawing = make_drawing(frames);
  }
  if (kind == module_kind::table && count <= rows.size()) {
    node.drawing = table_for(id, {rows.data(), count});
    // the editor passes the positions of the sounding voice. freeze the
    // two heads while drawing a single cycle through the same player.
    node.base[param::clock] = 3;
    if (selected.first) {
      node.base[param::group_clock] = 3;
    }
  }
  return node;
}

} // namespace

double* parameters() KNF_EXPORT(parameters) {
  return input.data();
}

double key_ratio(double key, double tracking) KNF_EXPORT(key_ratio) {
  return signal::key_ratio(key, tracking);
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

double grain_peak(double size_ms, double skew) KNF_EXPORT(grain_peak) {
  return dsp::sample_source::grain::peak(size_ms, skew);
}

double fraction(double phase) KNF_EXPORT(frac) {
  return signal::fraction(phase);
}

double protection(double value) KNF_EXPORT(protect) {
  return signal::protect(value);
}

double damping(double velocity, double full_cut) KNF_EXPORT(damping) {
  return 1 - signal::retained_gain(velocity, full_cut);
}

double glide_key(double progress, double steps, double snap) KNF_EXPORT(glide_key) {
  return signal::glide_key(0, steps, progress, snap);
}

double touch(double velocity, double curve, double floor_percent) KNF_EXPORT(touch) {
  return signal::touch(velocity, curve, floor_percent);
}

double amp_touch(double gain, double output_percent) KNF_EXPORT(amp_touch) {
  return signal::amp_touch(gain, output_percent);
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

double rise_limit(double cutoff, double lift) KNF_EXPORT(rise_limit) {
  return dsp::rise_limit(std::min(cutoff, dsp::frequency_limit), lift);
}

double comb_time(double pitch, double feedback, double damp) KNF_EXPORT(comb_time) {
  return dsp::comb_decay(pitch, feedback, damp).milliseconds();
}

double comb_feedback(double pitch, double feedback, double damp, double ms) KNF_EXPORT(
    comb_feedback
) {
  return dsp::comb_decay(pitch, feedback, damp).feedback_for(ms);
}

const double* filter_pitches(unsigned kind, double key, double rate) KNF_EXPORT(
    filter_pitches
) {
  if (kind == unsigned(module_kind::parallel)) {
    const dsp::harmonic_grid grid(read(module_kind::parallel), key, rate);
    result = {grid.pitch, grid.width};
    return result.data();
  }
  if (kind == unsigned(module_kind::mesh)) {
    const dsp::mesh_filter mesh(read(module_kind::mesh), key, rate);
    for (unsigned i = 0; i < dsp::mesh_delay::lines; ++i) {
      result[i] = mesh.frequency(i, rate);
    }
    return result.data();
  }
  if (kind == unsigned(module_kind::comb)) {
    const auto& m = read(module_kind::comb);
    const dsp::comb_tuning t(m, key, rate);
    const double pitch = rate / t.period;
    const double root = rate / t.ring_period();
    const double decay = dsp::comb_decay(pitch, m).milliseconds();
    result = {pitch, rate / t.spacing, t.feedback ? root : 0, 0, decay};
    return result.data();
  }
  if (kind >= unsigned(module_kind::count) || !is_filter(module_kind(kind))) {
    return nullptr;
  }
  const auto tuning = dsp::filter_pitches(read(module_kind(kind)), key, rate);
  result = {tuning.cutoff, tuning.second, tuning.ring, tuning.dip};
  return result.data();
}

double ladder_tap_at(unsigned kind, double key, double rate, double hz) KNF_EXPORT(
    ladder_tap_at
) {
  if (kind >= unsigned(module_kind::count) || !is_filter(module_kind(kind))) {
    return 0;
  }
  return dsp::ladder_tap_at(read(module_kind(kind)), key, rate, hz);
}

const double* transfer(
    unsigned kind,
    double freq,
    double key,
    double rate,
    double high,
    double damping,
    bool driven
) KNF_EXPORT(transfer) {
  const auto k = module_kind(kind);
  if (k == module_kind::parallel) {
    const auto z = dsp::divider::response(read(k), freq, rate);
    result = {z.real(), z.imag(), 0};
    return result.data();
  }
  if (!is_filter(k)) {
    return nullptr;
  }
  const auto settings = read(k);
  const auto z = dsp::filter_response(settings, freq, key, rate, {0, high, damping}, driven);
  result = {z.real(), z.imag(), double(dsp::needs_alignment(settings, driven))};
  return result.data();
}

const double* filter_reference(double frequency) KNF_EXPORT(filter_reference) {
  const auto z = dsp::oversampler_4x::reference(frequency);
  result = {z.real(), z.imag()};
  return result.data();
}

const double* part_stack(unsigned count, double detune, double spread, double pan) KNF_EXPORT(
    part_stack
) {
  if (!count || count > limits::part_stack) {
    return nullptr;
  }
  static std::array<double, 3 * limits::part_stack> positions;
  for (unsigned i = 0; i < count; ++i) {
    const player::stack_position member{i, count};
    positions[3 * i] = member.index;
    positions[3 * i + 1] = member.detune(detune);
    positions[3 * i + 2] = member.pan(pan, spread);
  }
  return positions.data();
}

const double* unison(unsigned kind, double cursor) KNF_EXPORT(unison) {
  if (kind >= unsigned(module_kind::count) || !is_oscillator(module_kind(kind))) {
    return nullptr;
  }
  const auto controls = read(module_kind(kind));
  const dsp::unison_layout layout(controls, cursor);
  static std::array<double, 1 + 7 * limits::unison> view;
  view[0] = layout.count;
  unsigned next = 1;
  for (unsigned slot = layout.first(); slot < layout.end(); ++slot) {
    const auto pos = layout.placement(slot);
    view[next++] = pos.cents;
    view[next++] = pos.phase;
    view[next++] = pos.pan;
    view[next++] = pos.lane;
    view[next++] = pos.weight;
    view[next++] = slot;
    view[next++] = pos.tune;
  }
  return view.data();
}

// draw each member at the same phase and pitch, before mixing the stack.
const float* stack_waves() KNF_EXPORT(stack_waves) {
  constexpr unsigned samples = 3 * dsp::quantum;
  constexpr double step = 1. / samples;
  static_assert(2 + (4 + samples) * limits::unison <= std::size(wave.buffer));
  const auto m = read(module_kind::osc);
  const dsp::unison_layout layout(m);
  const dsp::render_slice slice{48000, 48000 * step, 0, dsp::quantum};
  dsp::classic_state state;
  const dsp::classic_stack tones(m, slice, state, true);
  auto* output = wave.buffer.data();
  *output++ = float(layout.count);
  *output++ = samples;
  for (unsigned slot = layout.first(); slot < layout.end(); ++slot) {
    const double lane = layout.placement(slot).lane;
    dsp::classic_position start;
    const auto ramps = tones.member(start, lane, true);
    const dsp::classic_wave voice(ramps);
    *output++ = float(slot);
    *output++ = float(lane);
    *output++ = float(ramps.shape.start);
    *output++ = float(50 + (ramps.warp.start - .5) / dsp::classic_position::width_step);

    for (unsigned i = 0; i < samples; i += dsp::quantum) {
      std::array<double, dsp::quantum> phase;
      for (unsigned j = 0; j < phase.size(); ++j) {
        phase[j] = (i + j) * step;
      }
      voice.render(phase, step);
      output = std::copy(phase.begin(), phase.end(), output);
    }
  }
  return wave.buffer.data();
}

double unison_lean(double origin, double pan) KNF_EXPORT(unison_lean) {
  return dsp::unison_layout::lean_for(origin, pan);
}

double unison_spacing(double distance, double tuning) KNF_EXPORT(unison_spacing) {
  return dsp::unison_layout::spacing_for(distance, tuning);
}

double tuned(unsigned kind, double reference) KNF_EXPORT(tuned) {
  if (kind >= unsigned(module_kind::count) || !is_oscillator(module_kind(kind))) {
    return reference;
  }
  return dsp::tuned_hz(read(module_kind(kind)), reference);
}

const float* warped_cycle(
    node_id id, unsigned row_count, double hz, double rate, unsigned count, bool pulling
) KNF_EXPORT(warped_cycle) {
  if (!row_count || row_count > rows.size() || count < 2 ||
      count > (wave.buffer.size() - 2) / 2 ||
      !(hz > 0 && rate >= dsp::minimum_rate && rate <= dsp::maximum_rate)) {
    return nullptr;
  }

  // inspect the centre voice at its playing pitch, before stacking or audio inputs.
  auto node = wave_source(module_kind::table, id, row_count);
  auto& m = node.base;
  const dsp::oscillator_rates clock(m, hz, rate);
  const dsp::render_slice slice{rate, hz, 0, 1};
  const auto draw = [&](float* out) {
    dsp::table_bands pass({m, node.drawing}, clock.side_rate);
    dsp::table_position cursor;
    dsp::table_scan scan(m, slice, pass, {}, cursor);
    for (unsigned i = 0; i < count - 1; ++i) {
      const double phase = double(i) / (count - 1);
      out[i] = float(scan.render(0, phase).full);
    }
    out[count - 1] = out[0];
    if (pulling) {
      const double reach = dsp::table_pull::travel * pass.pull.radius;
      return reach ? float(100 * pass.pull.shift / reach) : 0.f;
    }
    return float(pass.warp.amount / dsp::table_warp::per_percent);
  };

  auto* out = wave.buffer.data();
  out[2 * count] = draw(out);
  out[2 * count + 1] = float(dsp::table_pull::travel);
  m[pulling ? param::pull : param::warp] = 0;
  draw(out + count);
  return out;
}

float* plot_grid() KNF_EXPORT(plot_grid) {
  return wave.buffer.data();
}

void repeat_grid_times(unsigned count) KNF_EXPORT(repeat_grid_times) {
  if (count > limits::repeat_steps) {
    return;
  }
  const auto m = read(module_kind::repeat);
  auto& edges = wave.buffer;
  double beats = 0;
  for (unsigned i = 0; i < count; ++i) {
    const double step = player::repeat_interval(m, i, int(edges[i]), int(edges[i + 1]));
    edges[i] = float(beats);
    beats += step;
  }
  edges[count] = float(beats);
}

unsigned comb_grid(double key, double rate, bool tap) KNF_EXPORT(comb_grid) {
  if (rate < dsp::minimum_rate || rate > dsp::maximum_rate) {
    return 0;
  }
  const dsp::comb_filter filter({read(module_kind::comb), key, rate});
  const double end = std::min(.5, 20000 / rate);
  auto& grid = wave.buffer;
  unsigned count = 0;

  // above the first resolved peaks retain one peak and valley per
  // interval of the logarithmic plot. keep the low turns in order.
  for (unsigned i = 0;; i += std::max(1u, i / 32)) {
    for (unsigned half = 0; half < 2; ++half) {
      const auto turn = 2 * i + half;
      const double tone = tap ? .5 * turn / filter.tuning().spacing : filter.tooth(turn);
      if (tone >= end || count >= grid.size()) {
        return count;
      }
      grid[count++] = float(rate * tone);
    }
  }
}

const double* phaser_grid(double rate, bool split) KNF_EXPORT(phaser_grid) {
  static std::array<double, 2 * dsp::phaser_bank::limit> grid;
  const dsp::phaser_bank bank(read(split ? module_kind::parallel : module_kind::phaser), rate);
  const auto points = std::span(grid).subspan(1, 2 * bank.count - 1);
  grid[0] = points.size();
  bank.crossings(points);
  return grid.data();
}

const float* convolver_curve(double rate, unsigned count, double input_rate) KNF_EXPORT(
    convolver_curve
) {
  if (count > wave.buffer.size() / 3 || rate < dsp::minimum_rate || rate > dsp::maximum_rate) {
    return nullptr;
  }
  const auto m = read(module_kind::convolve);
  const dsp::stereo_levels mix(m.mix(), signal::gain(m.trim()));
  static std::array<float, dsp::convolver::capacity> h;
  const auto size = dsp::convolver::response(m, cut, input_rate, rate, h);
  // Evaluate the actual finite response at the plot's log-spaced
  // frequencies. Keep phase for parallel paths and the dry/wet sum.
  auto* out = wave.buffer.data() + count;
  for (unsigned i = 0; i < count; ++i) {
    const double angle = 2 * signal::pi * wave.buffer[i] / rate;
    const double c = std::cos(angle);
    double a = 0, b = 0;
    for (unsigned j = size; j > 0; --j) {
      const double x = h[j - 1] + 2 * c * a - b;
      b = a;
      a = x;
    }
    out[2 * i] = float(mix.dry + mix.wet * (a - c * b));
    out[2 * i + 1] = float(-mix.wet * std::sin(angle) * b);
  }
  return out;
}

const float* tuned_response(unsigned kind, double rate, unsigned count, double key) KNF_EXPORT(
    tuned_response
) {
  if (count > wave.buffer.size() / 3 || rate < dsp::minimum_rate || rate > dsp::maximum_rate) {
    return nullptr;
  }
  const auto draw = [&](const auto& filter, double scale) {
    auto* out = wave.buffer.data() + count;
    for (unsigned i = 0; i < count; ++i) {
      const auto value = filter.response(wave.buffer[i] / scale);
      out[i * 2] = float(value.real());
      out[i * 2 + 1] = float(value.imag());
    }
    return out;
  };
  if (kind == unsigned(module_kind::parallel)) {
    return draw(dsp::harmonic_grid(read(module_kind::parallel), key, rate), 1.);
  }
  if (kind == unsigned(module_kind::mesh)) {
    return draw(dsp::mesh_filter(read(module_kind::mesh), key, rate), rate);
  }
  if (kind == unsigned(module_kind::comb)) {
    return draw(dsp::comb_filter({read(module_kind::comb), key, rate}), rate);
  }
  return nullptr;
}

const float* phaser_curve(double rate, unsigned count, bool split) KNF_EXPORT(phaser_curve) {
  if (count > wave.buffer.size() / 4 || rate < dsp::minimum_rate || rate > dsp::maximum_rate) {
    return nullptr;
  }
  const dsp::phaser_bank bank(read(split ? module_kind::parallel : module_kind::phaser), rate);
  auto* out = wave.buffer.data() + count;
  for (unsigned i = 0; i < count; ++i) {
    const auto [value, delay] = bank.at(wave.buffer[i]);
    out[i * 2] = float(value.real());
    out[i * 2 + 1] = float(value.imag());
    out[2 * count + i] = float(delay);
  }
  return out;
}

const float* eq_curve(double rate, unsigned count, unsigned selected) KNF_EXPORT(eq_curve) {
  std::array<dsp::eq_band, std::size(eq_bands)> bands;
  if (count > wave.buffer.size() / 3 || rate < dsp::minimum_rate || rate > dsp::maximum_rate) {
    return nullptr;
  }
  const auto m = read(module_kind::eq);
  for (unsigned i = 0; i < bands.size(); ++i) {
    bands[i] = dsp::eq_band(m, eq_bands[i], rate);
  }
  auto* out = wave.buffer.data() + count;
  for (unsigned i = 0; i < count; ++i) {
    const double t = std::tan(signal::pi * std::min(.49999, wave.buffer[i] / rate));
    std::complex<double> z{1, 0};
    for (unsigned j = 0; j < bands.size(); ++j) {
      if (selected == 0 || selected == j + 1) {
        z *= bands[j].response(t);
      }
    }
    out[2 * i] = float(z.real());
    out[2 * i + 1] = float(z.imag());
  }
  return out;
}

const float* comb_curve(double first, double stride, unsigned count) KNF_EXPORT(comb_curve) {
  if (count > wave.buffer.size() / 2) {
    return nullptr;
  }
  const auto shape = dsp::table_comb::from(read(module_kind::table));
  auto* out = wave.buffer.data();
  for (unsigned i = 0; i < count; ++i) {
    const auto [real, imag] = shape.response(first + stride * i);
    out[2 * i] = float(real);
    out[2 * i + 1] = float(imag);
  }
  return out;
}

bool peak_curve(unsigned kind, double pitch, unsigned count, bool band) KNF_EXPORT(peak_curve) {
  if (kind >= unsigned(module_kind::count) || count > wave.buffer.size() || !(pitch > 0)) {
    return false;
  }
  const auto m = read(module_kind(kind));
  if (!m.has(param::peak_gain)) {
    return false;
  }
  const dsp::peak_response shape(m, pitch);
  for (auto& ratio : std::span(wave.buffer).first(count)) {
    const double frequency = ratio * pitch;
    ratio = float(band ? shape.band_gain(frequency) : shape.decibels(frequency));
  }
  return true;
}

const double* formant(double frequency, double rate) KNF_EXPORT(formant) {
  if (!(frequency > 0 && rate >= dsp::minimum_rate && rate <= dsp::maximum_rate)) {
    return nullptr;
  }
  const auto m = read(module_kind::formant);
  const dsp::oscillator_rates clock(m, frequency, rate);
  const double hz = std::max(.001, clock.step * rate);
  const dsp::formant_packet band(m, hz, clock.side_rate);

  // draw the fundamental separately. sample the audible band, even if
  // a very low tuning moves its first significant harmonic above 1000.
  constexpr auto capacity = 512u;
  static std::array<double, 7 + capacity> view;
  const auto first = unsigned(std::max(2., std::floor(band.centre - 5 * band.sigma)));
  const auto end = unsigned(std::ceil(band.centre + 5 * band.sigma)) + 1;
  const auto stride = (end - first + capacity - 1) / capacity;
  const auto count = (end - first + stride - 1) / stride;
  view[0] = hz;
  view[1] = band.centre * hz;
  view[2] = band.bandwidth() * hz;
  view[3] = band.harmonic(1);
  view[4] = first;
  view[5] = stride;
  view[6] = count;
  for (unsigned i = 0; i < count; ++i) {
    view[7 + i] = band.harmonic(first + stride * i);
  }
  return view.data();
}

const double* shifts() KNF_EXPORT(shifts) {
  const auto [left, right] = dsp::frequency_offsets(read(module_kind::shifter));
  result = {left, right};
  return result.data();
}

const double* chorus(double phase) KNF_EXPORT(chorus) {
  const auto values = read(module_kind::chorus);
  const dsp::chorus_sweep sweep(values);
  static std::array<double, 2 + 4 * dsp::chorus_sweep::ensemble> view;
  const unsigned count = sweep.voices(values);
  view[0] = count;
  view[1] = dsp::chorus_sweep::longest;
  for (unsigned i = 0; i < count; ++i) {
    const double start = sweep.start(i, count);
    view[2 + i * 4] = start;
    view[3 + i * 4] = start + 2 * sweep.depth;
  }
  for (unsigned side = 0; side < 2; ++side) {
    const auto path =
        count == sweep.ensemble ? sweep.pairs(phase, side) : dsp::chorus_sweep::positions{};
    for (unsigned i = 0; i < count; ++i) {
      view[4 + i * 4 + side] = count == sweep.ensemble ? path[i] : sweep.delay(i, phase, side);
    }
  }
  return view.data();
}

// Bin the energy of a centred impulse in the wet signal. The two sides
// often have different attack shapes, particularly at low density.
const float* diffusion(double rate, unsigned bins) KNF_EXPORT(diffusion) {
  if (!bins || bins > wave.buffer.size() / 2 || rate < dsp::minimum_rate ||
      rate > dsp::maximum_rate) {
    return nullptr;
  }
  static dsp::diffuser cluster;
  cluster.reset();
  auto m = read(module_kind::diffuser);
  m[param::mix] = 100;
  const unsigned count = cluster.length(m, rate) + 1;
  std::fill_n(wave.buffer.begin(), 2 * bins, 0.f);
  dsp::stereo pulse;
  for (unsigned i = 0; i < count; i += dsp::quantum) {
    pulse.clear(dsp::quantum);
    if (!i) {
      pulse.left[0] = pulse.right[0] = 1;
    }
    cluster.run(m, rate, {pulse.left, pulse.right});
    for (unsigned k = 0; k < std::min(dsp::quantum, count - i); ++k) {
      const auto j = ((i + k) * (bins - 1) + (count - 1) / 2) / (count - 1);
      wave.buffer[j] += pulse.left[k] * pulse.left[k];
      wave.buffer[j + bins] += pulse.right[k] * pulse.right[k];
    }
  }
  return wave.buffer.data();
}

const double* room(double rate, unsigned count) KNF_EXPORT(room) {
  const dsp::room_response response(read(module_kind::room), rate);
  for (auto& frequency :
       std::span(wave.buffer).first(std::min<std::size_t>(count, wave.buffer.size()))) {
    frequency = float(response.decay_at(frequency, rate));
  }
  static std::array<
      double,
      6 + dsp::room_response::paths + 8 + 2 * dsp::room_stage::walls +
          3 * dsp::room_stage::surfaces>
      view;
  view[0] = response.flight.size();
  view[1] = response.decay;
  view[2] = response.treble;
  view[3] = response.rise;
  for (unsigned i = 0; i < response.flight.size(); ++i) {
    view[i + 4] = 1000. * (response.lead + response.flight[i]) / rate;
  }
  auto at = 4 + response.flight.size();
  const auto& stage = response.stage;
  for (const auto p : {stage.listener, stage.reach, stage.source}) {
    view[at++] = p.x;
    view[at++] = p.y;
  }
  view[at++] = stage.walls;
  for (const auto& point : stage.contacts) {
    view[at++] = point.x;
    view[at++] = point.y;
  }
  view[at++] = stage.surfaces;
  for (unsigned i = 0; i < stage.surfaces; ++i) {
    const auto& ray = stage.early[i];
    const double gain = response.surfaces[i].level * response.early_level;
    view[at++] = 1000. * ray.delay / rate;
    view[at++] = ray.left * gain;
    view[at++] = ray.right * gain;
  }
  view[at++] = response.bass;
  view[at++] = stage.separation;
  return view.data();
}

const double* trails(double rate, double bpm) KNF_EXPORT(trails) {
  const dsp::trail_grid grid(read(module_kind::trails), rate, bpm);
  static std::array<double, dsp::trail_grid::bands + 2> data;
  data[0] = grid.spacing;
  for (unsigned i = 0; i <= grid.bands; ++i) {
    data[i + 1] = i == grid.bands ? rate / 2 : grid.edge(i, rate);
  }
  return data.data();
}

const double* echo(double bpm) KNF_EXPORT(echo) {
  const dsp::delay_taps taps(read(module_kind::echo), bpm);
  // A row holds the input to one trip, grouped by the number of right
  // turns made so far. Taps listen along that trip. Only the end recurs.
  constexpr unsigned turns = 12;
  constexpr unsigned capacity = turns * (turns + 1) * dsp::delay_taps::count;

  struct arrival {
    double time;
    dsp::sample_pair level;
  };

  static std::array<arrival, capacity> arrivals;
  unsigned used = 0;
  std::array<dsp::sample_pair, turns + 1> row{};
  row[0] = {1, 1};
  for (unsigned n = 0; n < turns; ++n) {
    for (int k = int(n + 1); k >= 0; --k) {
      const auto input = row[k];
      row[k] = taps.send({input.left, k ? row[k - 1].right : 0});
      if (!input.left && !input.right) {
        continue;
      }
      const double start = (n - k) * taps.left + k * taps.right;
      for (unsigned i = 0; i < taps.count; ++i) {
        if (!taps.levels[i].audible()) {
          continue;
        }
        const auto add = [&](double delay, dsp::sample_pair x) {
          const double time = start + taps.positions[i] * delay;
          if (1000 * time <= catalog::echo_limit_ms && (x.left || x.right)) {
            arrivals[used++] = {time, taps.levels[i].pan(x)};
          }
        };
        add(taps.left, {input.left, 0});
        add(taps.right, {0, input.right});
      }
    }
  }

  // Add coincident reads before drawing their height.
  std::sort(arrivals.begin(), arrivals.begin() + used, [](const auto& a, const auto& b) {
    return a.time < b.time;
  });
  static std::array<double, 4 + 3 * capacity> view;
  view[0] = taps.left;
  view[1] = taps.right;
  view[2] = taps.feedback;
  unsigned end = 4;
  for (const auto& [time, level] : std::span(arrivals).first(used)) {
    if (end == 4 || time - view[end - 3] > 1e-8) {
      view[end] = time;
      view[end + 1] = view[end + 2] = 0;
      end += 3;
    }
    view[end - 2] += level.left;
    view[end - 1] += level.right;
  }
  view[3] = end;
  return view.data();
}

const float* follow(unsigned kind, unsigned samples, double seconds, double bpm) KNF_EXPORT(
    follow
) {
  if (samples < 2 || samples > wave.buffer.size() / 2 || seconds <= 0) {
    return nullptr;
  }
  const auto rate = samples / seconds;
  if (kind == unsigned(module_kind::follower)) {
    dsp::follower detector;
    detector.tune(read(module_kind::follower), rate);
    for (unsigned i = 0; i < samples; ++i) {
      const double x = i >= samples / 16 && i < samples * 5 / 16 ? 0.3 : 0;
      wave.buffer[i] = float(x);
      wave.buffer[i + samples] = float(detector.step(x));
    }
  } else if (kind < unsigned(module_kind::count) && remembers_motion(module_kind(kind))) {
    auto m = read(module_kind(kind));
    const drawing_data empty;
    player::motion_memory response;
    for (unsigned i = 0; i < samples; ++i) {
      const double t = i / rate;
      player::render_time time{rate, i, 1, i, i + 1, t * bpm / 60};
      double x = i >= samples / 12 && i < samples / 2 ? .85 : 0;
      if (m.kind() == module_kind::hold) {
        x = .5 + .45 * signal::sine(1.28 * t + .08);
        m[param::trigger] = 50 + 50 * signal::sine(3 * t - .25);
      }
      m[param::level] = 100 * x;
      wave.buffer[i] = float(x);
      wave.buffer[i + samples] = float(response.step({m, empty}, time));
    }
  } else {
    return nullptr;
  }
  return wave.buffer.data();
}

const float* compression(unsigned samples, double low, double high) KNF_EXPORT(compression) {
  if (samples < 2 || samples > wave.buffer.size()) {
    return nullptr;
  }
  const dsp::compression_curve curve(read(module_kind::compressor));
  for (unsigned i = 0; i < samples; ++i) {
    const double input = low + (high - low) * i / (samples - 1);
    wave.buffer[i] = float(input - curve.reduction(input));
  }
  return wave.buffer.data();
}

const float* transistor_curve(unsigned samples, double span) KNF_EXPORT(transistor_curve) {
  if (samples < 2 || samples > wave.buffer.size()) {
    return nullptr;
  }
  const auto m = read(module_kind::transistor);
  for (unsigned i = 0; i < samples; ++i) {
    const double voltage = span * (2.0 * i / (samples - 1) - 1);
    wave.buffer[i] = float(dsp::transistor_current(m, voltage));
  }
  return wave.buffer.data();
}

double transistor_peak(double loss) KNF_EXPORT(transistor_peak) {
  return dsp::transistor_voltage(read(module_kind::transistor), loss);
}

double drive_scale() KNF_EXPORT(drive_scale) {
  return dsp::chebyshev::scale(read(module_kind::drive));
}

const float* drive(unsigned samples, double peak, double span) KNF_EXPORT(drive) {
  if (samples < 2 || samples > wave.buffer.size()) {
    return nullptr;
  }
  dsp::drive_transfer(
      read(module_kind::drive), std::span(wave.buffer).first(samples), peak, span
  );
  return wave.buffer.data();
}

double* mode_input(unsigned axis) KNF_EXPORT(mode_input) {
  switch (axis) {
  case 0:
    return modes.levels.data();
  case 1:
    return modes.cents.data();
  case 2:
    return modes.lengths.data();
  case 3:
    return modes.group.data();
  default:
    return nullptr;
  }
}

dsp::resonator_tuning body_tuning(const control_values& m, double key, bool partner) noexcept {
  dsp::resonator_tuning tuning(m, key);
  return partner ? tuning.companion(m) : tuning;
}

const double* resonances(double key, bool partner) KNF_EXPORT(resonances) {
  const auto m = read(module_kind::body);
  const auto tuning = body_tuning(m, key, partner);
  const auto mallet = dsp::strike_for(m);
  static std::array<double, 5 * limits::modes> view;
  for (unsigned i = 0; i < limits::modes; ++i) {
    const auto mode = tuning.mode(modes, i);
    const double strike = mallet.drive(tuning.geometry, i);
    view[5 * i] = mode.frequency;
    view[5 * i + 1] = mode.decay;
    view[5 * i + 2] = std::abs(modes.levels[i] * strike);
    view[5 * i + 3] = mode.duration();
    view[5 * i + 4] = strike;
  }
  return view.data();
}

const double* surface_profile(
    unsigned mode, unsigned count, bool strike, bool partner
) KNF_EXPORT(surface_profile) {
  static std::array<double, 513> shape;
  if (mode >= limits::modes || count > shape.size() || count < 2) {
    return nullptr;
  }
  const auto m = read(module_kind::body);
  const auto tuning = body_tuning(m, 60, partner);
  auto mallet = dsp::strike_for(m);
  for (unsigned i = 0; i < count; ++i) {
    const double x = double(i) / (count - 1);
    mallet.position = 100 * x;
    shape[i] = strike ? mallet.drive(tuning.geometry, mode)
                      : dsp::contact_weight(tuning.geometry, mode, x, 0);
  }
  return shape.data();
}

// scaling speed and pressure together scales both travelling waves by the
// same amount. one stroke per slope covers the entire speed/pressure plane.
const double* bow_map(double key, double rate, unsigned count) KNF_EXPORT(bow_map) {
  static std::array<double, 65> curve;
  if (count < 3 || count > curve.size() ||
      !(rate >= dsp::minimum_rate && rate <= dsp::maximum_rate)) {
    return nullptr;
  }

  constexpr unsigned period = dsp::bowed_string::period;
  static const auto sine = [] {
    std::array<double, period> s{};
    for (unsigned i = 0; i < period; ++i) {
      s[i] = std::sin(signal::tau * i / period);
    }
    return s;
  }();

  auto m = read(module_kind::bow);
  const double hz = dsp::bow_stroke::frequency(m, signal::hz(key), rate);
  curve[0] = curve[count - 1] = 0;
  for (unsigned i = 1; i + 1 < count; ++i) {
    const double u = double(i) / (count - 1);
    m[param::speed] = 100 * (1 - u);
    m[param::force] = 100 * u;
    const dsp::bow_stroke stroke(m, hz);
    dsp::bowed_string string;
    for (unsigned t = 0; t < 36 * period; ++t) {
      string.advance(stroke);
    }

    // only the played pitch lights up. a louder squeak can lack the root.
    double x = 0, y = 0;
    for (unsigned t = 0; t < 4 * period; ++t) {
      const double v = string.advance(stroke).bridge;
      x += sine[t % period] * v;
      y += sine[(t + period / 4) % period] * v;
    }
    curve[i] = std::hypot(x, y) / (2 * period * stroke.speed);
  }
  return curve.data();
}

const double* wire_positions() KNF_EXPORT(wire_positions) {
  const auto& settings = read(module_kind::snare);
  static std::array<double, 2 * limits::strands> view;
  for (unsigned i = 0; i < limits::strands; ++i) {
    const dsp::wire_position at(settings, i);
    view[2 * i] = at.hz;
    view[2 * i + 1] = at.gap_db;
  }
  return view.data();
}

const double* string_modes(double key, double rate, unsigned count) KNF_EXPORT(string_modes) {
  if (count > limits::partials || !(rate >= dsp::minimum_rate && rate <= dsp::maximum_rate)) {
    return nullptr;
  }
  const dsp::string_tuning tuning(read(module_kind::string), key, rate);
  static std::array<double, 3 * limits::partials> view;
  for (unsigned i = 0; i < count; ++i) {
    const auto mode = tuning.partial(i + 1, rate);
    view[3 * i] = mode.frequency;
    view[3 * i + 1] = mode.decay_ms;
    view[3 * i + 2] = mode.strength;
  }
  return view.data();
}

double* frame(unsigned index) KNF_EXPORT(frame) {
  return index == 2 ? frames.pace.data() : frames.tones.at(index).data();
}

const double* levels() KNF_EXPORT(levels) {
  harmonics.update(read(module_kind::wave), frames);
  return harmonics.levels.data();
}

double* contact_input() KNF_EXPORT(contact_input) {
  static std::array<double, limits::contacts * std::size(catalog::contact_attributes)> values;
  return values.data();
}

static contact_point contact_at(unsigned i) {
  contact_point point;
  const auto* value = contact_input() + i * std::size(catalog::contact_attributes);
  for (const auto& field : catalog::contact_attributes) {
    point.*field.member = *value++;
  }
  return point;
}

namespace {
contact_pattern read_contacts(unsigned count) {
  contact_pattern pattern;
  pattern.points.reserve(count);
  for (unsigned i = 0; i < count; ++i) {
    pattern.points.push_back(contact_at(i));
  }
  return pattern;
}
} // namespace

const double* contact_curve(double key, double duration, double rate) KNF_EXPORT(
    contact_curve
) {
  const auto point = contact_at(0);
  const dsp::contact_controls settings(
      read(module_kind::contact), signal::hz(key), duration * .01
  );
  const dsp::contact_shape shape(point, settings, rate);
  constexpr auto steps = 32u;
  static std::array<double, 8 + 3 * (steps + 1)> view;
  view[0] = steps;
  view[1] = point.at * settings.time * settings.spacing;
  view[2] = shape.rise;
  view[3] = shape.decay;
  view[4] = shape.sweep;
  view[5] = shape.width;
  view[6] = shape.level;
  view[7] = settings.time * settings.spacing;
  // sample each side of the peak separately so even a 0.1 ms tap keeps its shape.
  for (unsigned i = 0; i <= steps; ++i) {
    const double t = double(i) / steps;
    view[8 + 3 * i] = shape.gain(shape.rise * t);
    view[9 + 3 * i] = shape.gain(shape.rise + shape.decay * t);
    view[10 + 3 * i] = shape.frequency(shape.rise + shape.sweep * t);
  }
  return view.data();
}

// the ruler and this waveform both use the drawing's own clock, before
// performance controls. render the sum so opposite polarities cancel.
const float* contact_wave(
    unsigned count, unsigned mask, unsigned samples, double rate
) KNF_EXPORT(contact_wave) {
  // Allow the last tap's rise, tail and the ruler's right margin.
  if (!count || count > limits::contacts || (mask >> count) ||
      !(rate >= dsp::minimum_rate && rate <= dsp::maximum_rate) || samples > 3 * rate) {
    return nullptr;
  }
  const auto pattern = read_contacts(count);

  const auto m = read(module_kind::contact);
  dsp::contact_source source;
  dsp::source_output out;
  static std::vector<float> audio;
  audio.resize(samples);
  for (unsigned i = 0; i < samples; i += dsp::quantum) {
    const auto n = std::min(dsp::quantum, samples - i);
    const dsp::render_slice span{rate, signal::hz(60), i * 1000. / rate, n};
    source.render(m, pattern, span, out, mask);
    const auto& channel = mask ? out.detail : out.audio;
    std::copy_n(channel.begin(), n, audio.data() + i);
  }
  return audio.data();
}

double ridge_position(double at, double last, double place) KNF_EXPORT(ridge_position) {
  return dsp::ridge_position(at, last, place);
}

bool plays_hit(unsigned number, unsigned first, unsigned every, unsigned mask) KNF_EXPORT(
    plays_hit
) {
  return dsp::plays_hit(number, first, every, mask);
}

unsigned shifted_step(unsigned position, unsigned count, int shift) KNF_EXPORT(shifted_step) {
  return count ? dsp::shifted_step(position, count, shift) : 0;
}

const double* dust_impacts(unsigned first, unsigned count) KNF_EXPORT(dust_impacts) {
  static std::array<double, 1 + 2 * 256> data;
  if (count > (data.size() - 1) / 2) {
    return nullptr;
  }
  const auto m = read(module_kind::dust);
  dsp::dust_sequence stream(m, first);
  data[0] = stream.offset;
  for (unsigned i = 0; i < count; ++i) {
    const auto hit = stream.advance(m);
    data[2 * i + 1] = hit.strength;
    data[2 * i + 2] = hit.gap;
  }
  return data.data();
}

const float* field_relief(unsigned seed, double ridges, double time, double rate) KNF_EXPORT(
    field_relief
) {
  // average power over each display column so the fine detail stays legible.
  static std::array<float, 360> profile;
  constexpr unsigned samples = 16;
  const double speed = 1000 / time;
  const double depth = dsp::field_surface::depth(ridges, speed);
  const dsp::field_surface surface(seed, speed / rate);
  for (unsigned x = 0; x < profile.size(); ++x) {
    double sum = 0;
    for (unsigned i = 0; i < samples; ++i) {
      const double t = (x + (i + .5) / samples) / profile.size();
      const double weight = surface.pressure(t, depth);
      sum += weight * weight;
    }
    profile[x] = float(std::sqrt(sum / samples));
  }
  return profile.data();
}

double* offsets() KNF_EXPORT(partial_offsets) {
  static std::array<double, limits::partials> pitch;
  return pitch.data();
}

std::uint8_t* partial_group() KNF_EXPORT(partial_group) {
  static std::array<std::uint8_t, limits::partials> selected;
  return selected.data();
}

double retention(double age, double ring) KNF_EXPORT(partial_retention) {
  return dsp::retention(age, ring);
}

double air_power(double mix, double offset) KNF_EXPORT(partial_air_power) {
  return dsp::spectral_air::power(mix, offset);
}

double taper(double position) KNF_EXPORT(partial_taper) {
  return dsp::partial_region::taper(position);
}

// draw the same pre-shift frequency window that divides the audio.
const double* overtones(double key, unsigned count, double cursor, bool moving) KNF_EXPORT(
    overtones
) {
  static std::array<double, 6 + 4 * limits::partials> values;
  if (count > limits::partials) {
    return nullptr;
  }
  const auto bank = read(module_kind::bank);
  const dsp::partial_region region(
      bank, signal::hz(key), std::span(partial_group(), count), moving
  );
  values[0] = region.fundamental;
  values[1] = region.transpose;
  values[2] = region.strength;
  values[3] = region.centre;
  values[4] = region.radius;
  values[5] = region.scale;
  for (unsigned i = 0; i < count; ++i) {
    const double harmonic = region.harmonic(i, offsets()[i]);
    const auto member = region.member(i, harmonic);
    values[6 + i] = harmonic;
    values[6 + count + i] = member.weight;
    values[6 + 2 * count + i] = member.pan;
    if (cursor >= 0) {
      values[6 + 3 * count + i] = dsp::staggered(cursor, member.depth);
    }
  }
  return values.data();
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
  return wave.buffer.size();
}

float* cut_input(unsigned count) KNF_EXPORT(cut_input) {
  if (count < 2 || count > limits::max_rate * limits::recording_seconds) {
    return nullptr;
  }
  cut.resize(count);
  return cut.data();
}

const double* orbit_bounds(unsigned frames, double rate, double played) KNF_EXPORT(
    orbit_bounds
) {
  const auto m = read(module_kind::take);
  const auto window = dsp::orbit_window::from(m, frames, rate);
  result = {window.centre, window.radius, dsp::sample_hz(m, played)};
  return result.data();
}

const float* sampled_orbit(
    double centre, double radius, double hz, double rate, unsigned length
) KNF_EXPORT(sampled_orbit) {
  if (length > wave.buffer.size() || rate < dsp::minimum_rate || rate > dsp::maximum_rate) {
    return nullptr;
  }
  dsp::orbit_cycle(cut, {centre, radius}, hz, rate, std::span(wave.buffer).first(length));
  return wave.buffer.data();
}

const float* sampled_cycle(unsigned size) KNF_EXPORT(sampled_cycle) {
  cycles.front().samples = wavetable::from_period(cut, size);
  return cycles.front().samples.data();
}

double cycle_error(double period) KNF_EXPORT(cycle_error) {
  return wavetable::cycle_error(cut, period);
}

const float* cycle_window(double first, double period, unsigned size) KNF_EXPORT(cycle_window) {
  auto& samples = cycles.front().samples;
  samples = wavetable::from_window(cut, first, period, size);
  return samples.size() == size ? samples.data() : nullptr;
}

const float* sampled_motion(double rate, unsigned stride) KNF_EXPORT(sampled_motion) {
  dsp::follower detector;
  detector.tune(read(module_kind::follower), rate);
  // The recording has already been copied into a private analysis buffer.
  // Keep the peak in each slice, just as a live input does between ticks.
  unsigned n = 0, i = 0;
  double peak = 0;
  for (const float x : cut) {
    peak = std::max(peak, detector.step(std::abs(x)));
    if (++i == stride) {
      cut[n++] = float(peak);
      i = 0;
      peak = 0;
    }
  }
  if (i) {
    cut[n] = float(peak);
  }
  return cut.data();
}

const double* sampled_tone(double rate, double release) KNF_EXPORT(sampled_tone) {
  dsp::imprint reader;
  reader.analyse(cut, rate, release);
  const auto& frame = reader.meter;
  static std::array<double, 1 + std::size(imprint_bands)> shape;
  shape[0] = frame.level;
  std::copy(frame.source.begin(), frame.source.end(), shape.begin() + 1);
  return shape.data();
}

float* wave_cycle(unsigned index, double at, unsigned size) KNF_EXPORT(wave_cycle) {
  if (index >= cycles.size() || !wavetable::accepts(size)) {
    return nullptr;
  }
  cycles[index].at = at;
  cycles[index].samples.resize(size);
  return cycles[index].samples.data();
}

const fft::bin* wave_spectrum() KNF_EXPORT(wave_spectrum) {
  static_assert(sizeof(fft::bin) == 2 * sizeof(float));
  bins = table::spectrum_of(cycles.front().samples);
  return bins.data();
}

fft::bin* wave_coefficients(unsigned size) KNF_EXPORT(wave_coefficients) {
  if (!wavetable::accepts(size)) {
    return nullptr;
  }
  bins.resize(size / 2);
  return bins.data();
}

const float* wave_synthesize() KNF_EXPORT(wave_synthesize) {
  auto& samples = cycles.front().samples;
  samples = table::synthesize(bins);
  return samples.data();
}

bool wave_row(
    unsigned index,
    double at,
    unsigned start,
    unsigned length,
    unsigned mode,
    unsigned first,
    unsigned last
) KNF_EXPORT(wave_row) {
  if (index >= rows.size() || start >= cycles.size() || length > cycles.size() - start ||
      mode >= std::size(catalog::table_modes)) {
    return false;
  }
  blend = table_mode(mode);
  selected = {first, last};
  rows[index] = {at, std::span(cycles).subspan(start, length)};
  return true;
}

const float* blend_cycle(unsigned mode, double t) KNF_EXPORT(blend_cycle) {
  if (mode >= std::size(catalog::table_modes) || !(t >= 0 && t <= 1) ||
      cycles.front().samples.size() != cycles[1].samples.size()) {
    return nullptr;
  }
  auto& first = cycles.front().samples;
  first = wavetable::materialize(first, cycles[1].samples, table_mode(mode), t);
  return first.data();
}

// These drawings can span many frames. The editor sends only changed material
// and refers to the same immutable copy in each view of a connection.
void wave_clear() KNF_EXPORT(wave_clear) {
  materials = {};
}

bool wave_drawing(unsigned slot, unsigned model, const char* data, unsigned size) KNF_EXPORT(
    wave_drawing
) {
  const auto kind = module_kind(model);
  if (slot >= materials.size() || (kind != module_kind::bank && kind != module_kind::field)) {
    return false;
  }
  materials[slot] = document::read_drawing(kind, {data, size});
  return valid_drawing(kind, materials[slot]);
}

float* wave_recording(unsigned slot, double rate, unsigned count) KNF_EXPORT(wave_recording) {
  if (slot >= materials.size() || !(rate >= limits::min_rate && rate <= limits::max_rate) ||
      count < 2 || count > limits::recording_seconds * rate) {
    return nullptr;
  }
  auto item = std::make_shared<recording>();
  item->rate = rate;
  item->audio.resize(count);
  materials[slot] = item;
  return item->audio.data();
}

bool wave_input(
    unsigned index, node_id follows, unsigned kind, unsigned shape, node_id id, node_id trigger
) KNF_EXPORT(wave_input) {
  if (kind >= unsigned(module_kind::count) || index >= limits::chain - 1) {
    return false;
  }
  return wave.input(index, follows, trigger, wave_source(module_kind(kind), id, shape));
}

unsigned* wave_hit_numbers() KNF_EXPORT(wave_hit_numbers) {
  return wave.hit_numbers();
}

bool wave_effect(unsigned kind) KNF_EXPORT(wave_effect) {
  if (kind >= unsigned(module_kind::count)) {
    return false;
  }
  const auto model = module_kind(kind);
  module_spec processor(model);
  processor.base = read(model);
  if (model == module_kind::body) {
    processor.drawing = make_drawing(modes);
  }
  return wave.effect(std::move(processor));
}

bool wave_link(node_id from, node_id to, int stop) KNF_EXPORT(wave_link) {
  return wave.connect(from, to, stop, read(module_kind::wire));
}

// The triangle is the upper voice below its stop and the lower one above it.
// Its phase follows the same rotation used in the audio blend.
double triangle_bend(double wave, double warp) KNF_EXPORT(triangle_bend) {
  const double width = dsp::classic_position::width_at(warp);
  const auto turn = dsp::classic_morph::rotation(wave < 1 ? 0 : 1, {width});
  return width - turn.start * (wave - 1);
}

double wave_pitch() KNF_EXPORT(wave_pitch) {
  return wave.frequency;
}

double wave_clock_hz() KNF_EXPORT(wave_clock_hz) {
  return wave.clock_hz;
}

double wave_clock_span() KNF_EXPORT(wave_clock_span) {
  return wave.span;
}

const float* wave_crossings() KNF_EXPORT(wave_crossings) {
  return wave.crossings.data();
}

const float* wave_window() KNF_EXPORT(wave_window) {
  return wave.window.data();
}

unsigned wave_capture_size() KNF_EXPORT(wave_capture_size) {
  return wave.captured.size();
}

const float* trace(
    unsigned kind,
    node_id follows,
    double rate,
    unsigned count,
    double hz,
    double duration,
    double bpm,
    unsigned rows,
    node_id id,
    unsigned length,
    unsigned view,
    node_id clock
) KNF_EXPORT(waveform) {
  if (kind >= unsigned(module_kind::count)) {
    return nullptr;
  }
  return wave.render(
      wave_source(module_kind(kind), id, rows),
      follows,
      count,
      rate,
      hz,
      duration * .01,
      bpm,
      length,
      wave_view(view),
      clock
  );
}

} // namespace knf::host::plots
