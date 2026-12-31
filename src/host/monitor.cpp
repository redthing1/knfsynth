#include "host/monitor.hpp"
#include "knf/dsp/effects/resonance.hpp"
#include "knf/dsp/effects/resonator.hpp"

#include <algorithm>

namespace knf::host {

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
    const player::key_state& key, player::gate_stamp at, player::repeat_position position
) noexcept {
  const auto& note = key.trigger;
  append(
      {1,
       double(key.root),
       double(note.key),
       double(note.pad),
       double(note.alternate),
       double(key.rule),
       double(note.velocity),
       double(position.step),
       double(at.sample),
       at.beat,
       double(at.id),
       double(position.accent)}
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

template <typename... Values>
void monitor::record(unsigned type, node_id id, Values... values) noexcept {
  if (begin(type, id, sizeof...(values))) {
    ((data[end++] = values), ...);
  }
}

void monitor::active(node_id id, player::part_meter value) noexcept {
  const auto type = value.newest ? report::active : report::release;
  record(type, id, value.age, value.gate, value.pitch, value.beats, value.key, value.velocity);
  const auto count = unsigned(value.stack.size());
  if (count && begin(report::stack, id, 2 + 2 * count)) {
    data[end++] = count;
    data[end++] = value.member;
    for (const auto& member : value.stack) {
      data[end++] = member.pitch;
      data[end++] = member.pan;
    }
  }
}

void monitor::contribution(node_id id, double amount) noexcept {
  record(report::contribution, id, amount);
}

void monitor::resolved(node_id id, unsigned port, double value) noexcept {
  record(report::control + port, id, value);
}

void monitor::decay(node_id id, double age, double selected) noexcept {
  record(report::decay, id, age, selected);
}

void monitor::table(
    node_id id, const dsp::source_voices::table_meter& head, bool moving
) noexcept {
  // leave the resolved controls intact. the moving playhead can be far
  // from either endpoint, especially under modulation.
  if (moving) {
    record(report::scan, id, head.x * 100, head.y * 100, head.returning);
  }
  record(report::band, id, head.pass.hz, head.pass.full, head.pass.upper, head.pass.gain);
  if (head.group_x >= 0) {
    record(report::group, id, head.group_x * 100, head.group_y * 100, head.group_returning);
  }
}

void monitor::launch(node_id id, std::span<const dsp::oscillator_launch> members) noexcept {
  const auto words = (members.size() + ticks_per_word - 1) / ticks_per_word;
  if (!begin(report::launch, id, 1 + words + members.size())) {
    return;
  }

  // six played phases or three raw clocks fit exactly in a double,
  // including the native JSON round trip.
  data[end++] = members.size();
  auto ticks = members;
  while (!ticks.empty()) {
    const auto count = std::min<std::size_t>(ticks.size(), ticks_per_word);
    std::uint64_t word{};
    for (unsigned i = 0; i < count; ++i) {
      word |= std::uint64_t(ticks[i].played) << (8 * i);
    }
    data[end++] = double(word);
    ticks = ticks.subspan(count);
  }
  for (const auto& member : members) {
    data[end++] = double(
        member.main | (std::uint64_t(member.side) << 16) | (std::uint64_t(member.sub) << 32)
    );
  }
}

void monitor::tuning(node_id id, double phase, double hz) noexcept {
  record(report::tuning, id, phase, hz);
}

void monitor::frozen(node_id id, std::array<unsigned, 2> frames) noexcept {
  record(report::frozen, id, frames[0], frames[1]);
}

void monitor::cursor(node_id id, double value) noexcept {
  record(report::cursor, id, value);
}

void monitor::phases(node_id id, std::span<const double> positions) noexcept {
  if (begin(report::phases, id, 1 + positions.size())) {
    data[end++] = positions.size();
    std::copy(positions.begin(), positions.end(), data.begin() + end);
    end += positions.size();
  }
}

void monitor::variation(node_id id, unsigned step, unsigned held) noexcept {
  record(report::variation, id, step, held);
}

void monitor::excursion(node_id id, double low, double high) noexcept {
  record(report::excursion, id, low, high);
}

void monitor::balance(node_id id, double dry_energy, double wet_energy) noexcept {
  if (dry_energy > 0 || wet_energy > 0) {
    record(report::balance, id, dry_energy, wet_energy);
  }
}

void monitor::captured(node_id id, dsp::receive_tape::window cut) noexcept {
  record(report::captured, id, cut.age, cut.back, cut.length);
}

void monitor::levels(node_id id, double input, double output) noexcept {
  record(report::levels, id, input, output);
}

void monitor::grains(
    node_id id, std::span<const dsp::sample_source::grain> grains, unsigned struck
) noexcept {
  if (begin(report::grains, id, 2 + 2 * unsigned(grains.size()))) {
    data[end++] = grains.size();
    data[end++] = struck;
    for (const auto& g : grains) {
      data[end++] = g.cursor;
      data[end++] = g.window_phase();
    }
  }
}

void monitor::compression(node_id id, const dsp::compression_meter& meter) noexcept {
  record(
      report::compression,
      id,
      meter.detector,
      meter.reduction,
      meter.dry_energy,
      meter.wet_energy
  );
}

void monitor::lift(node_id id, const dsp::lift_meter& meter) noexcept {
  if (begin(report::lift, id, 5)) {
    for (double gain : meter.gain) {
      data[end++] = gain;
    }
    data[end++] = meter.dry_energy;
    data[end++] = meter.wet_energy;
  }
}

void monitor::outlets(node_id id, std::span<const double> peaks) noexcept {
  if (std::ranges::any_of(peaks, [](double v) { return v > 0; }) &&
      begin(report::outlets, id, 1 + peaks.size())) {
    data[end++] = peaks.size();
    std::copy(peaks.begin(), peaks.end(), data.begin() + end);
    end += peaks.size();
  }
}

void monitor::imprint(node_id id, const dsp::imprint_meter& meter) noexcept {
  if (begin(report::imprint, id, 1 + 2 * meter.source.size())) {
    data[end++] = meter.level;
    for (const auto* curve : {&meter.source, &meter.output}) {
      std::copy(curve->begin(), curve->end(), data.begin() + end);
      end += curve->size();
    }
  }
}

void monitor::ringing(node_id id, const dsp::modal_energy& energy) noexcept {
  if (!begin(report::ringing, id, 2 * limits::modes)) {
    return;
  }
  for (const auto* side : {&energy.a, &energy.b}) {
    std::copy(side->begin(), side->end(), data.begin() + end);
    end += side->size();
  }
}

void monitor::filter(node_id id, const dsp::filter_peaks& peak) noexcept {
  if (peak.input > 0) {
    record(report::loss, id, 10 * std::log10(1 + peak.input));
  }
  if (peak.cells > 0) {
    record(report::cells, id, 10 * std::log10(1 + peak.cells));
  }
  if (peak.range.high > 0) {
    record(report::cutoff, id, peak.range.low, peak.range.high, peak.range.damping);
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
      record(report::value, output.id, output.value);
    }
    for (const auto& rule : player.current()->rules()) {
      const auto& active = rule.cycle.position();
      if (active.step >= 0) {
        record(report::step, rule.settings.id, active.step);
        record(report::accent, rule.settings.id, active.accent);
      }
    }
  }

  const auto live = player.expression();
  record(report::value, ids::pressure, live.pressure);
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

    record(report::beats, 0, v->controls.key.beats.elapsed);
    const auto& values = v->controls.values;
    for (unsigned i = 0; i < player::input_count; ++i) {
      if (ids::inputs[i] != ids::pressure) {
        record(report::value, ids::inputs[i], values[i]);
      }
    }
    if (v->playing.pressure) {
      record(report::note_pressure, 0, *v->playing.pressure);
    }
    const auto& mods = player.current()->settings().modulators;
    for (unsigned i = 0; i < mods.size(); ++i) {
      const auto& mod = mods[i];
      record(report::value, mod.id, values[player::input_count + i]);
      if (v->controls.held[i]) {
        record(report::hold, mod.id, v->locks[i]);
      }
    }
  } else {
    record(report::value, ids::wheel, live.wheel);
  }

  data[0] = end;
  return data.data();
}
} // namespace knf::host
