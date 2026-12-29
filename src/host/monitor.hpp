#pragma once

#include "knf/player/instrument.hpp"

namespace knf::host {

using strike_record = std::array<double, 11>;
using strike_packet = std::array<double, 1 + limits::events * std::tuple_size_v<strike_record>>;

class monitor : public player::note_listener, private player::meter_sink {
  // each source and insert chain can fill independently. a moving table
  // uses up to eleven records. a resonator sends one header and two mode arrays.
  static constexpr unsigned header = 16;
  static constexpr auto records = limits::parts * (5 + 11 * limits::chain) +
                                  player::input_count + 1 + 3 * limits::modulators +
                                  limits::routes;
  static constexpr auto inserts = limits::parts * limits::chain + limits::bus;
  static constexpr auto per_insert = 2 + 2 * limits::modes;
  static_assert(per_insert >= 4 * 3); // four records for a driven filter
  std::array<double, header + 3 * records + per_insert * inserts> data{};
  strike_packet hits{};
  unsigned end{}, count{};

  void record(unsigned type, node_id id, double value) noexcept;
  void append(strike_record) noexcept;
  void struck(const player::note&, node_id) noexcept override;
  void generated(const player::key_state&, player::gate_stamp, int) noexcept override;
  void ended(node_id, player::gate_stamp) noexcept override;
  void cycle(node_id, player::frame, double, player::cycle_phase) noexcept override;
  void interrupted() noexcept override;
  void active(node_id, player::part_meter) noexcept override;
  void resolved(node_id, unsigned port, double value) noexcept override;
  void decay(node_id, double age, double selected) noexcept override;
  void table(node_id, const dsp::source_voices::table_meter&, bool moving) noexcept override;
  void cursor(node_id, double) noexcept override;
  void variation(node_id, unsigned step, unsigned held) noexcept override;
  void excursion(node_id, double low, double high) noexcept override;
  void levels(node_id, double input, double output) noexcept override;
  void filter(node_id, const dsp::filter_peaks&) noexcept override;
  void ringing(node_id, const dsp::modal_energy&) noexcept override;

public:
  const double* read(player::instrument&, node_id pad, double rate) noexcept;
  const double* take_hits() noexcept;
};

} // namespace knf::host
