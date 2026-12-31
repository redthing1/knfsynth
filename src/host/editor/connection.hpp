#pragma once
#include "host/editor/commands.hpp"
#include "host/editor/feedback.hpp"
#include "host/editor/recorder.hpp"

#include <memory>

namespace knf::host::editor {
enum class result { ignored, invalid, sent, changed, loaded, ready, poll };

// main-thread endpoint for the shared editor. only the two mailboxes
// cross the audio boundary, neither contains a window or a script handle.
class connection {
  session& project;
  commands input;
  feedback meters;
  recorder take;
  std::unique_ptr<spectrum> analyzer;
  wave_sources saved, draft;
  bool attached{}, visible{true}, clear_preview{};
  uint64_t opened{};
  unsigned revision{};

  bool send(action);
  void detach() noexcept;

public:
  explicit connection(session& project) : project(project) {}

  result receive(std::string_view packet);
  std::string display(double rate);
  void show(bool) noexcept;
  void close() noexcept;

  player::note_listener* listener() noexcept {
    return meters.listener();
  }

  void consume(performance& output, gesture_sink& sink) noexcept {
    input.consume(output, sink);
  }

  void capture(
      player::instrument& synth,
      double rate,
      std::span<const float> left,
      std::span<const float> right
  ) noexcept {
    take.append(unsigned(rate + .5), left, right, synth.recent_frames(), &synth);
    meters.capture(synth, rate, left, right);
  }
};
} // namespace knf::host::editor
