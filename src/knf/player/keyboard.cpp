
#include "knf/player/keyboard.hpp"

#include <algorithm>

namespace knf::player {
using action = key_action::kind;

bool key_address::matches(key_address selector) const noexcept {
  return (selector.channel == -1 || channel == selector.channel) &&
         (selector.pitch == -1 || pitch == selector.pitch) &&
         (selector.identity == -1 || identity == selector.identity);
}

void keyboard::end(unsigned index, bool cut) noexcept {
  const auto& key = held[index];
  events[size++] = {cut ? action::cut : action::release, key.handle, key.address.pitch, 0};
  std::move(held.begin() + index + 1, held.begin() + count, held.begin() + index);
  --count;
}

void keyboard::lift(key_address filter, bool cut, bool only_lifted) noexcept {
  for (unsigned i = count; i > 0; --i) {
    auto& key = held[i - 1];
    if (!key.address.matches(filter) || (only_lifted && !key.lifted)) {
      continue;
    }
    if (!cut && pedal[unsigned(key.address.channel)]) {
      if (!key.lifted) {
        key.lifted = true;
        events[size++] = {action::key_sustain, key.handle, key.address.pitch, 0};
      }
    } else {
      end(i - 1, cut);
    }
  }
}

void keyboard::start(key_address address, int velocity) noexcept {
  if (address.channel < 0 || address.channel >= 16 || address.pitch < 0 ||
      address.pitch >= 128 || velocity < 1 || velocity > 127) {
    return;
  }
  // a fresh strike with the same identity owns the next release. a note
  // already under the pedal rings independently until the pedal rises.
  for (unsigned i = 0; i < count; ++i) {
    const auto& key = held[i];
    if (!key.lifted && key.address.matches(address) &&
        key.address.identity == address.identity) {
      end(i, false);
      break;
    }
  }
  if (count == held.size()) {
    end(0, true);
  }
  if (++serial == 0) {
    ++serial;
  }
  held[count++] = {address, serial};
  events[size++] = {
      action::press, serial, address.pitch, double(velocity), address.channel + 1
  };
}

void keyboard::send_expression(key_address filter, action type, double value) noexcept {
  // the pedal can keep an earlier strike of the same pitch sounding.
  // only fingers still on the keys can change their expression.
  for (unsigned i = 0; i < count; ++i) {
    auto& key = held[i];
    if (key.lifted || !key.address.matches(filter)) {
      continue;
    }
    if (type == action::key_pressure) {
      key.touched = true;
    } else if (type == action::clear_pressure) {
      if (!key.touched) {
        continue;
      }
      key.touched = false;
    }
    events[size++] = {type, key.handle, key.address.pitch, value};
  }
}

std::span<const key_action> keyboard::pressure(key_address filter, double value) noexcept {
  size = 0;
  if (value >= 0 && value <= 1) {
    send_expression(filter, action::key_pressure, value);
  }
  return output();
}

std::span<const key_action> keyboard::tuning(key_address filter, double semitones) noexcept {
  size = 0;
  send_expression(filter, action::key_tuning, semitones);
  return output();
}

void keyboard::controller(int channel, int number, int value) noexcept {
  const auto index = unsigned(channel);
  if (number == 1) {
    events[size++] = {action::wheel, 0, 0, double(value)};
  } else if (number == 64 || number == 121) {
    pedal[index] = number == 64 && value >= 64;
    if (!pedal[index]) {
      lift({channel}, false, true);
    }
    if (number == 121) {
      send_expression({channel}, action::clear_pressure, 0);
      events[size++] = {action::bend, 0, 0, 0};
      events[size++] = {action::pressure, 0, 0, 0};
      events[size++] = {action::wheel, 0, 0, 0};
    }
  } else if (number == 120 || number == 123) {
    lift({channel}, number == 120);
  }
}

std::span<const key_action> keyboard::midi(int status, int first, int second) noexcept {
  size = 0;
  if (status < 0x80 || status > 0xef || first < 0 || first > 127 || second < 0 ||
      second > 127) {
    return {};
  }
  const int channel = status & 15;
  const key_address key{channel, first};
  switch (status & 0xf0) {
  case 0x90:
    if (second) {
      start(key, second);
      break;
    }
    [[fallthrough]];
  case 0x80:
    lift(key, false);
    break;
  case 0xa0:
    return pressure(key, second / 127.);
  case 0xb0:
    controller(channel, first, second);
    break;
  case 0xd0:
    events[size++] = {action::pressure, 0, 0, double(first)};
    break;
  case 0xe0:
    events[size++] = {action::bend, 0, 0, ((second * 128 + first) / 8192. - 1) * 2};
    break;
  }
  return output();
}

std::span<const key_action> keyboard::press(key_address key, int velocity) noexcept {
  size = 0;
  start(key, velocity);
  return output();
}

std::span<const key_action> keyboard::release(key_address key, bool cut) noexcept {
  size = 0;
  lift(key, cut);
  return output();
}

std::span<const key_action> keyboard::disconnect() noexcept {
  pedal.reset();
  return release({});
}

void keyboard::reset() noexcept {
  count = size = serial = 0;
  pedal.reset();
}
} // namespace knf::player
