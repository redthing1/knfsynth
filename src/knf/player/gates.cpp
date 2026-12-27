#include "knf/player/gates.hpp"

#include <algorithm>

namespace knf::player {
void gates::start(const key_state& key, frame now, int position) noexcept {
  if (!sink) {
    return;
  }
  if (count == open.size()) {
    sink->interrupted();
    close(now, [](const auto&) { return true; });
  }
  if (!++serial) {
    ++serial;
  }
  open[count++] = {key.rule, key.trigger.id, key.gate, key.automatic, serial};
  sink->generated(key, {now, elapsed, serial}, position);
}

void gates::release(node_id rule, frame now) noexcept {
  close(now, [rule](const auto& note) { return note.rule == rule; });
}

void gates::expire(std::span<const key_state> keys, frame now) noexcept {
  close(now, [keys](const auto& note) {
    // a pattern event can overlap its next pass with the same identity.
    return std::none_of(keys.begin(), keys.end(), [&](const auto& key) {
      return key.trigger.id == note.parent && key.automatic == note.automatic &&
             key.gate == note.until;
    });
  });
}

void gates::stop(frame now) noexcept {
  close(now, [](const auto&) { return true; });
  elapsed = 0;
}
} // namespace knf::player
