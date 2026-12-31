#include "host/editor/feedback.hpp"

#include <algorithm>

namespace knf::host::editor {
void feedback::capture(
    player::instrument& synth,
    double rate,
    std::span<const float> left,
    std::span<const float> right
) noexcept {
  auto& trace = synth.trace();
  if (!watching.load(std::memory_order_acquire)) {
    trace.select({});
    meters.take_hits();
    return;
  }

  trace.select(observed.load(std::memory_order_relaxed));
  for (size_t i = 0; i < left.size(); ++i) {
    recent[position] = .5f * (left[i] + right[i]);
    position = (position + 1) % recent.size();
  }

  if (ready.load(std::memory_order_acquire)) {
    return;
  }
  const auto* status = meters.read(synth, focus.load(std::memory_order_relaxed), rate);
  display.status = {status, size_t(status[0])};
  display.strikes = {};
  if (const auto* notes = meters.take_hits()) {
    const auto count = unsigned(notes[0]);
    std::copy_n(notes, count, hits.begin());
    display.strikes = {hits.data(), count};
  }
  std::rotate_copy(recent.begin(), recent.begin() + position, recent.end(), scope.begin());
  display.scope = scope;
  display.observed = trace.range();
  display.signals = std::span(signals).first(trace.copy_to(signals));
  ready.store(true, std::memory_order_release);
}

std::optional<frame> feedback::read() const noexcept {
  if (!ready.load(std::memory_order_acquire)) {
    return {};
  }
  return display;
}
} // namespace knf::host::editor
