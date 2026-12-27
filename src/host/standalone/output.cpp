#include "host/standalone/output.hpp"

#include <iterator>

namespace knf::host::standalone {
namespace {
constexpr unsigned sizes[]{64, 128, 256, 512, 768, 1024, 1536, 2048};
}

audio_output::~audio_output() {
  close();
  if (initialized) {
    ma_context_uninit(&context);
  }
}

void audio_output::close() noexcept {
  if (opened) {
    // a disconnected server may never request another buffer. stopping
    // first wakes the driver loop before teardown tries to join it.
    ma_device_stop(&stream);
    ma_device_uninit(&stream);
    opened = false;
  }
}

bool audio_output::prepare() {
  if (!initialized) {
    initialized = ma_context_init(nullptr, 0, nullptr, &context) == MA_SUCCESS;
  }
  // Pulse divides its target buffer into smaller server write requests.
  // leave it enough queued audio for a scheduling delay between requests.
  if (initialized && !period) {
    period = context.backend == ma_backend_pulseaudio ? 2048 : 128;
  }
  return initialized;
}

void audio_output::play(
    ma_device* stream, void* output, const void*, ma_uint32 frames
) noexcept {
  auto& self = *static_cast<audio_output*>(stream->pUserData);
  self.app.render(static_cast<float*>(output), frames);
  self.callbacks.fetch_add(1, std::memory_order_relaxed);
}

bool audio_output::start() {
  const bool reconnect = !opened;
  close();
  if (!prepare()) {
    return false;
  }

  auto config = ma_device_config_init(ma_device_type_playback);
  config.playback.pDeviceID = selection ? &*selection : nullptr;
  config.playback.format = ma_format_f32;
  config.playback.channels = 2;
  config.sampleRate = runtime::rate;
  config.periodSizeInFrames = period;
  config.noFixedSizedCallback = MA_TRUE;
  config.dataCallback = play;
  config.pUserData = this;

  if (ma_device_init(&context, &config, &stream) != MA_SUCCESS) {
    return false;
  }
  if (reconnect) {
    app.resume();
  }
  previous = callbacks.load(std::memory_order_relaxed);
  if (ma_device_start(&stream) != MA_SUCCESS) {
    ma_device_uninit(&stream);
    return false;
  }
  opened = true;
  return true;
}

void audio_output::check() {
  const auto count = callbacks.load(std::memory_order_relaxed);
  if (!opened || !ma_device_is_started(&stream) || previous == count) {
    close();
    start();
    return;
  }
  previous = count;
}

port_list audio_output::outputs() {
  port_list list{{"System output"}};
  available.clear();
  ma_device_info* devices{};
  ma_uint32 count{};
  if (prepare() &&
      ma_context_get_devices(&context, &devices, &count, nullptr, nullptr) == MA_SUCCESS) {
    for (unsigned i = 0; i < count; ++i) {
      list.names.emplace_back(devices[i].name);
      available.push_back(devices[i].id);
      if (selection && ma_device_id_equal(&*selection, &devices[i].id)) {
        list.selected = i + 1;
      }
    }
  }
  return list;
}

bool audio_output::choose_output(unsigned index) {
  if (index > available.size()) {
    return false;
  }
  if (index) {
    selection = available[index - 1];
  } else {
    selection.reset();
  }
  return start();
}

port_list audio_output::buffer() const {
  port_list list;
  for (auto size : sizes) {
    if (size == period) {
      list.selected = unsigned(list.names.size());
    }
    list.names.push_back(std::to_string(size) + " frames");
  }
  return list;
}

bool audio_output::choose_buffer(unsigned index) {
  if (index >= std::size(sizes)) {
    return false;
  }
  period = sizes[index];
  return start();
}
} // namespace knf::host::standalone
