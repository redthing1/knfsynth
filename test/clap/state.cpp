#include "host.hpp"

#include <algorithm>
#include <cstring>

namespace {
int64_t CLAP_ABI write_part(const clap_ostream_t* out, const void* src, uint64_t length) {
  auto n = std::min<uint64_t>(length, 73);
  static_cast<std::string*>(out->ctx)->append(static_cast<const char*>(src), n);
  return int64_t(n);
}

int64_t CLAP_ABI read_part(const clap_istream_t* in, void* dest, uint64_t length) {
  auto& rest = *static_cast<std::string_view*>(in->ctx);
  auto n = std::min<uint64_t>({length, rest.size(), 113});
  std::memcpy(dest, rest.data(), n);
  rest.remove_prefix(n);
  return int64_t(n);
}
} // namespace

std::string save(const clap_plugin_t* plugin) {
  const auto& state = extension<clap_plugin_state_t>(plugin, CLAP_EXT_STATE);
  std::string data;
  const clap_ostream_t stream{&data, write_part};
  CHECK(state.save(plugin, &stream));
  return data;
}

bool restore(const clap_plugin_t* plugin, std::string_view bytes) {
  const auto& state = extension<clap_plugin_state_t>(plugin, CLAP_EXT_STATE);
  const clap_istream_t stream{&bytes, read_part};
  return state.load(plugin, &stream);
}
