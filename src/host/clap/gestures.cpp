#include "host/clap/plugin.hpp"

namespace knf::clap {
namespace {
// editor changes take effect at the start of the block that receives them.
class gestures final : public host::gesture_sink {
  const clap_output_events_t* stream;

  void emit(const clap_event_header_t& header) noexcept {
    if (stream && stream->try_push) {
      stream->try_push(stream, &header);
    }
  }

  void edge(unsigned id, uint16_t type) noexcept {
    const clap_event_param_gesture_t event{
        {sizeof(event), 0, CLAP_CORE_EVENT_SPACE_ID, type, CLAP_EVENT_IS_LIVE}, id
    };
    emit(event.header);
  }

public:
  explicit gestures(const clap_output_events_t* output) : stream(output) {}

  void begin(unsigned id) noexcept override {
    edge(id, CLAP_EVENT_PARAM_GESTURE_BEGIN);
  }

  void value(unsigned id, double number) noexcept override {
    const clap_event_param_value_t event{
        {sizeof(event),
         0,
         CLAP_CORE_EVENT_SPACE_ID,
         CLAP_EVENT_PARAM_VALUE,
         CLAP_EVENT_IS_LIVE},
        id,
        nullptr,
        -1,
        -1,
        -1,
        -1,
        number
    };
    emit(event.header);
  }

  void end(unsigned id) noexcept override {
    edge(id, CLAP_EVENT_PARAM_GESTURE_END);
  }
};
} // namespace

void edit(
    instance& plugin, host::performance& sound, const clap_output_events_t* stream
) noexcept {
  gestures host(stream);
  plugin.ui.link.consume(sound, host);
}
} // namespace knf::clap
