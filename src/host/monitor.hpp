#pragma once

#include "host/meters.hpp"
#include "knf/player/instrument.hpp"

namespace knf::host {

using strike_record = std::array<double, report::strike_width>;
using strike_packet = std::array<double, 1 + limits::events * std::tuple_size_v<strike_record>>;

class monitor : public player::note_listener, private player::meter_sink {
  // source and insert chains can fill independently. a moving table sends
  // two scan heads, cursor, passband, launch and relative tuning.
  static constexpr unsigned header = 16;
  static constexpr auto records =
      5 * limits::parts + player::input_count + 2 + 4 * limits::modulators + 2 * limits::routes;
  static constexpr auto phase_words = limits::voices * limits::modulators;
  static constexpr auto stack_words = (4 + 2 * limits::part_stack) * limits::parts;
  static constexpr auto sources = limits::parts * limits::chain;
  static constexpr unsigned ticks_per_word = 6;
  static constexpr auto launch_words =
      limits::unison + (limits::unison + ticks_per_word - 1) / ticks_per_word;
  static constexpr auto table_words = 2 * 5 + 3 + 6 + 3 + launch_words + 4;
  static constexpr auto grain_words =
      11 + 2 * std::tuple_size_v<decltype(dsp::sample_source::grain_player::grains)>;
  // The soundboard publishes its input/output, two rows of wires and the mic position.
  static constexpr auto board_words = 4 + 3 + dsp::soundboard::readings + 3;
  static constexpr auto per_source =
      std::max<std::size_t>({table_words, grain_words, board_words});
  static constexpr auto per_insert = 2 + 2 * limits::modes;
  static constexpr auto per_bus = 3 + 2 * std::size(imprint_bands);
  static_assert(per_bus >= per_insert);
  static_assert(per_insert >= 2 * 3 + 5); // both drive meters and a cutoff range
  std::array<
      double,
      header + 3 * records + phase_words + stack_words + (per_source + per_insert) * sources +
          per_bus * limits::bus>
      data{};
  strike_packet hits{};
  unsigned end{}, count{};

  bool begin(unsigned type, node_id id, unsigned values) noexcept;
  template <typename... Values>
  void record(unsigned type, node_id id, Values... values) noexcept;
  void append(strike_record) noexcept;
  void struck(const player::note&, node_id) noexcept override;
  void generated(
      const player::key_state&, player::gate_stamp, player::repeat_position
  ) noexcept override;
  void ended(node_id, player::gate_stamp) noexcept override;
  void cycle(node_id, player::frame, double, player::cycle_phase) noexcept override;
  void interrupted() noexcept override;
  void active(node_id, player::part_meter) noexcept override;
  void contribution(node_id, double amount) noexcept override;
  void resolved(node_id, unsigned port, double value) noexcept override;
  void decay(node_id, double age, double selected) noexcept override;
  void table(node_id, const dsp::source_voices::table_meter&, bool moving) noexcept override;
  void launch(node_id, std::span<const dsp::oscillator_launch>) noexcept override;
  void tuning(node_id, double phase, double hz) noexcept override;
  void cursor(node_id, double) noexcept override;
  void phases(node_id, std::span<const double>) noexcept override;
  void frozen(node_id, std::array<unsigned, 2>) noexcept override;
  void grains(
      node_id, std::span<const dsp::sample_source::grain>, unsigned struck
  ) noexcept override;
  void variation(node_id, unsigned step, unsigned held) noexcept override;
  void excursion(node_id, double low, double high) noexcept override;
  void captured(node_id, dsp::receive_tape::window) noexcept override;
  void levels(node_id, double input, double output) noexcept override;
  void balance(node_id, double dry_energy, double wet_energy) noexcept override;
  void compression(node_id, const dsp::compression_meter&) noexcept override;
  void lift(node_id, const dsp::lift_meter&) noexcept override;
  void imprint(node_id, const dsp::imprint_meter&) noexcept override;
  void outlets(node_id, std::span<const double>) noexcept override;
  void filter(node_id, const dsp::filter_peaks&) noexcept override;
  void ringing(node_id, const dsp::modal_energy&) noexcept override;

public:
  const double* read(player::instrument&, node_id pad, double rate) noexcept;
  const double* take_hits() noexcept;
};

} // namespace knf::host
