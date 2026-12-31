
#pragma once
#include "knf/patch/catalog.hpp"

#include <bitset>

namespace knf::player {
// a port owns its pressed keys and sustain pedal. a host can address two
// simultaneous strikes on one key with different note IDs.
struct key_address {
  int channel{-1};
  int pitch{-1};
  int identity{-1};

  bool matches(key_address selector) const noexcept;
};

struct key_action {
  enum class kind {
    press,
    release,
    cut,
    pressure,
    bend,
    wheel,
    key_pressure,
    clear_pressure,
    key_sustain,
    key_tuning
  };
  kind type;
  node_id handle;
  int pitch;
  double value;
  int channel{};
};

class keyboard {
public:
  // a controller reset can release or clear pressure on every key
  // before resetting pitch, channel pressure and wheel.
  static constexpr unsigned max_events = limits::held_keys + 3;

private:
  struct held_key {
    key_address address;
    node_id handle;
    bool lifted{}, touched{};
  };

  std::array<held_key, limits::held_keys> held{};
  unsigned count{};
  std::bitset<16> pedal;
  node_id serial{};

  std::array<key_action, max_events> events{};
  unsigned size{};

  void end(unsigned index, bool cut) noexcept;
  void lift(key_address filter, bool cut, bool only_lifted = false) noexcept;
  void start(key_address, int velocity) noexcept;
  void controller(int channel, int number, int value) noexcept;
  void send_expression(key_address, key_action::kind, double value) noexcept;

  std::span<const key_action> output() const noexcept {
    return {events.data(), size};
  }

public:
  // consume the returned span before sending the next event.
  std::span<const key_action> midi(int status, int first, int second) noexcept;
  std::span<const key_action> press(key_address, int velocity) noexcept;
  std::span<const key_action> release(key_address, bool cut = false) noexcept;
  std::span<const key_action> pressure(key_address, double value) noexcept;
  std::span<const key_action> tuning(key_address, double semitones) noexcept;
  std::span<const key_action> disconnect() noexcept;
  void reset() noexcept;
};
} // namespace knf::player
