#include "host/monitor.hpp"
#include "knf/dsp/effects/resonance.hpp"
#include "knf/dsp/effects/resonator.hpp"
#include "knf/dsp/signal.hpp"

#include <algorithm>

namespace knf::host {
namespace {
constexpr unsigned scan_port = 16 + limits::ports;
constexpr unsigned launch_port = scan_port + 4;
constexpr unsigned held_port = scan_port + 7;
constexpr unsigned cutoff_port = held_port + 1;
constexpr unsigned ringing_port = cutoff_port + 2;
constexpr unsigned group_port = ringing_port + 1;
constexpr unsigned excursion_port = group_port + 3;
constexpr unsigned damping_port = excursion_port + 2;
constexpr unsigned compression_port = damping_port + 1;
constexpr unsigned grains_port = compression_port + 1;
constexpr unsigned lift_port = grains_port + 1;
} // namespace

void monitor::append(strike_record record) noexcept {
  if (count == limits::events) {
    interrupted();
    return;
  }
  const auto index = 1 + record.size() * count++;
  std::copy(record.begin(), record.end(), hits.begin() + index);
}

void monitor::struck(const player::note& note, node_id rule) noexcept {
  append(
      {0,
       double(note.id),
       double(note.key),
       double(note.pad),
       double(note.alternate),
       double(rule),
       double(note.velocity),
       double(note.channel)}
  );
}

void monitor::generated(
    const player::key_state& key, player::gate_stamp at, int position
) noexcept {
  const auto& note = key.trigger;
  append(
      {1,
       double(note.key - key.shift),
       double(note.key),
       double(note.pad),
       double(note.alternate),
       double(key.rule),
       double(note.velocity),
       double(position),
       double(at.sample),
       at.beat,
       double(at.id)}
  );
}

void monitor::ended(node_id rule, player::gate_stamp at) noexcept {
  append({2, double(rule), double(at.id), double(at.sample), at.beat});
}

void monitor::cycle(
    node_id rule, player::frame at, double beat, player::cycle_phase phase
) noexcept {
  append({4, double(rule), double(at), beat, double(phase)});
}

void monitor::interrupted() noexcept {
  count = 0;
  append({3});
}

const double* monitor::take_hits() noexcept {
  if (!count) {
    return nullptr;
  }
  hits[0] = 1 + std::tuple_size_v<strike_record> * count;
  count = 0;
  return hits.data();
}

bool monitor::begin(unsigned type, node_id id, unsigned values) noexcept {
  if (end + 2 + values > data.size()) {
    return false;
  }
  data[end++] = type;
  data[end++] = id;
  return true;
}

void monitor::record(unsigned type, node_id id, double value) noexcept {
  if (begin(type, id, 1)) {
    data[end++] = value;
  }
}

void monitor::active(node_id id, player::part_meter value) noexcept {
  if (begin(value.newest ? 0 : 9, id, 6)) {
    data[end++] = value.age;
    data[end++] = value.gate;
    data[end++] = value.pitch;
    data[end++] = value.beats;
    data[end++] = value.key;
    data[end++] = value.velocity;
  }
}

void monitor::resolved(node_id id, unsigned port, double value) noexcept {
  record(16 + port, id, value);
}

void monitor::decay(node_id id, double age, double selected) noexcept {
  record(13, id, age);
  record(14, id, selected);
}

void monitor::table(
    node_id id, const dsp::source_voices::table_meter& head, bool moving
) noexcept {
  // leave the resolved controls intact. the moving playhead can be far
  // from either endpoint, especially under modulation.
  constexpr auto first = scan_port;
  if (moving) {
    record(first, id, head.x * 100);
    record(first + 1, id, head.y * 100);
    record(first + 2, id, head.returning);
  }
  if (begin(first + 3, id, 4)) {
    data[end++] = head.pass.hz;
    data[end++] = head.pass.full;
    data[end++] = head.pass.upper;
    data[end++] = head.pass.gain;
  }
  if (head.group_x >= 0) {
    record(group_port, id, head.group_x * 100);
    record(group_port + 1, id, head.group_y * 100);
    record(group_port + 2, id, head.group_returning);
  }
}

void monitor::launch(node_id id, std::span<const std::uint8_t> ticks) noexcept {
  const auto words = (ticks.size() + ticks_per_word - 1) / ticks_per_word;
  if (!begin(launch_port, id, 1 + words)) {
    return;
  }

  // six ticks fit exactly in a double, including the native JSON round trip.
  data[end++] = ticks.size();
  while (!ticks.empty()) {
    const auto count = std::min<std::size_t>(ticks.size(), ticks_per_word);
    std::uint64_t word{};
    for (unsigned i = 0; i < count; ++i) {
      word |= std::uint64_t(ticks[i]) << (8 * i);
    }
    data[end++] = double(word);
    ticks = ticks.subspan(count);
  }
}

void monitor::cursor(node_id id, double value) noexcept {
  record(1, id, value);
}

void monitor::variation(node_id id, unsigned step, unsigned held) noexcept {
  record(5, id, step);
  record(held_port, id, held);
}

void monitor::excursion(node_id id, double low, double high) noexcept {
  record(excursion_port, id, low);
  record(excursion_port + 1, id, high);
}

void monitor::levels(node_id id, double input, double output) noexcept {
  record(10, id, input);
  record(11, id, output);
}

void monitor::grains(node_id id, std::span<const dsp::sample_source::grain> grains) noexcept {
  if (begin(grains_port, id, 1 + 2 * unsigned(grains.size()))) {
    data[end++] = grains.size();
    for (const auto& g : grains) {
      data[end++] = g.cursor;
      data[end++] = g.phase;
    }
  }
}

void monitor::compression(node_id id, const dsp::compression_meter& meter) noexcept {
  if (begin(compression_port, id, 4)) {
    data[end++] = meter.detector;
    data[end++] = meter.reduction;
    data[end++] = meter.dry_energy;
    data[end++] = meter.wet_energy;
  }
}

void monitor::lift(node_id id, const dsp::lift_meter& meter) noexcept {
  if (begin(lift_port, id, 5)) {
    for (double gain : meter.gain) {
      data[end++] = gain;
    }
    data[end++] = meter.dry_energy;
    data[end++] = meter.wet_energy;
  }
}

void monitor::ringing(node_id id, const dsp::modal_energy& energy) noexcept {
  if (!begin(ringing_port, id, 2 * limits::modes)) {
    return;
  }
  for (const auto* side : {&energy.a, &energy.b}) {
    std::copy(side->begin(), side->end(), data.begin() + end);
    end += side->size();
  }
}

void monitor::filter(node_id id, const dsp::filter_peaks& peak) noexcept {
  if (peak.input > 0) {
    record(2, id, 10 * std::log10(1 + peak.input));
  }
  if (peak.cells > 0) {
    record(15, id, 10 * std::log10(1 + peak.cells));
  }
  if (peak.range.high > 0) {
    record(cutoff_port, id, peak.range.low);
    record(cutoff_port + 1, id, peak.range.high);
    if (peak.range.damping > 0) {
      record(damping_port, id, peak.range.damping);
    }
  }
}

const double* monitor::read(player::instrument& player, node_id pad, double rate) noexcept {
  end = header;
  const auto status = player.read_meters(*this, pad);
  data[1] = status.now / rate;
  data[2] = status.position;
  data[3] = status.running;
  data[4] = status.step;
  data[5] = status.count;
  data[6] = status.peak;
  data[7] = -1;
  data[15] = status.host_bpm;

  if (player.current()) {
    for (const auto& output : player.current()->modulation().outputs) {
      record(3, output.id, output.value);
    }
    for (const auto& rule : player.current()->rules()) {
      const auto& active = rule.cycle.position();
      if (active.step >= 0) {
        record(5, rule.settings.id, active.step);
        record(6, rule.settings.id, active.accent);
      }
    }
  }

  if (const auto* v = status.current) {
    const auto& note = v->playing.trigger;
    data[7] = note.key;
    data[8] = note.velocity;
    data[9] = note.pad;
    data[10] = note.alternate;
    data[11] = 1000. * (status.now - v->start) / rate;
    data[12] = status.now >= v->playing.gate ? 1000. * (v->playing.gate - v->start) / rate : -1;
    data[13] = v->phase;
    data[14] = status.pitch;

    record(12, 0, v->controls.key.beats.elapsed);
    const auto& values = v->controls.values;
    for (unsigned i = 0; i < player::input_count; ++i) {
      record(3, ids::inputs[i], values[i]);
    }
    const auto& mods = player.current()->settings().modulators;
    for (unsigned i = 0; i < mods.size(); ++i) {
      const auto& mod = mods[i];
      record(3, mod.id, values[player::input_count + i]);
      if (mod.kind() == module_kind::lfo && mod.base.on()) {
        cursor(mod.id, signal::fraction(v->cycles[i]));
      }
      if (v->controls.held[i]) {
        record(4, mod.id, v->locks[i]);
      }
    }
  } else {
    const auto live = player.expression();
    record(3, ids::pressure, live.pressure);
    record(3, ids::wheel, live.wheel);
  }

  data[0] = end;
  return data.data();
}
} // namespace knf::host
