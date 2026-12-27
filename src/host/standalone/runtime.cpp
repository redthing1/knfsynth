#include "host/standalone/runtime.hpp"

#include <algorithm>

namespace knf::host::standalone {
namespace {
// local edits reach the session. only a plug-in has automation lanes to write.
struct local_gestures final : gesture_sink {
  void begin(unsigned) noexcept override {}

  void value(unsigned, double) noexcept override {}

  void end(unsigned) noexcept override {}
};
} // namespace

bool runtime::open(std::string file) {
  return project.load(std::move(file)) && project.activate(rate, window.observer());
}

std::string runtime::message(std::string_view packet, bool online) {
  using editor::result;
  const auto status = window.receive(packet);
  // the audio callback normally drains the editor queue. only after it
  // has stopped can the window take over for disconnected editing.
  if (!online) {
    apply_edits();
  }
  if (status == result::ready || status == result::poll) {
    return window.display(online ? rate : 0);
  }
  if (status == result::invalid) {
    return R"({"error":"Could not apply edit"})";
  }
  return {};
}

performance& runtime::apply_edits() noexcept {
  auto& output = project.begin_block();
  local_gestures edits;
  window.consume(output, edits);
  return output;
}

void runtime::resume() noexcept {
  // a key played while disconnected shouldn't sound several seconds late.
  input.discard();
  auto& output = apply_edits();
  const bool preview = output.player().inspect().running;
  output.reset();
  if (preview) {
    output.player().loop(true);
  }
}

void runtime::render(float* stereo, unsigned frames) noexcept {
  auto& output = apply_edits();
  input.consume(output);

  // the driver chooses the callback size. keep scratch space bounded even
  // when it requests more than the usual number of frames.
  constexpr unsigned capacity = 256;
  float left[capacity], right[capacity];
  while (frames) {
    const auto n = std::min(frames, capacity);
    output.player().render({left, n}, {right, n});
    window.capture(output.player(), rate, {left, n}, {right, n});
    for (unsigned i = 0; i < n; ++i) {
      *stereo++ = left[i];
      *stereo++ = right[i];
    }
    frames -= n;
  }
}
} // namespace knf::host::standalone
