
#include "knf/player/keyboard.hpp"
#include "host/wasm/export.hpp"

namespace {
knf::player::keyboard keys;
std::array<double, 1 + 5 * knf::player::keyboard::max_events> output;
} // namespace

// one decoder instance per browser input. a port disconnect lifts even
// sustained keys and leaves the other devices alone.
const double* midi(int status, int first, int second) KNF_EXPORT(midi) {
  auto changes = status < 0 ? keys.disconnect() : keys.midi(status, first, second);
  auto* next = output.data();
  *next++ = changes.size();
  for (const auto& event : changes) {
    *next++ = unsigned(event.type);
    *next++ = event.handle;
    *next++ = event.pitch;
    *next++ = event.value;
    *next++ = event.channel;
  }
  return output.data();
}
