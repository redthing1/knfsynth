#include "document/document.hpp"
#include "host/wasm/banks.hpp"
#include "host/wasm/export.hpp"
#include "host/wasm/tables.hpp"

namespace {
using namespace knf;
std::vector<char> bytes;
document::recordings decoded;
std::string converted;
std::vector<drawing_data> drawings;
} // namespace

// called from the editor's own instance. decoded audio stays valid until the
// editor has taken a copy for drawing and sending to the audio worklet.
char* reserve_bytes(unsigned count) KNF_EXPORT(bytes) {
  if (count > limits::file_bytes) {
    return nullptr;
  }
  bytes.resize(count);
  return bytes.data();
}

const char* check(unsigned mode) KNF_EXPORT(check) {
  const std::string_view data(bytes.data(), bytes.size());
  decoded.clear();
  converted.clear();
  if (mode == 2) {
    return document::collect(data, decoded);
  }
  return document::validate(data, mode == 1 ? &decoded : nullptr, &converted);
}

double inherited_release(double decay) KNF_EXPORT(inherited_release) {
  return document::inherited_release(decay);
}

const char* converted_file() KNF_EXPORT(converted_file) {
  return converted.empty() ? nullptr : converted.c_str();
}

// an editor gesture can only refer to immutable rows already accepted on
// import. these headers are sufficient for validation and never enter a player.
void reference(const char* id, unsigned size, double rate) KNF_EXPORT(reference) {
  auto item = std::make_shared<recording>();
  item->rate = rate;
  decoded.emplace(std::string(id, size), std::move(item));
}

bool bank_input(const double* data, unsigned size) KNF_EXPORT(bank_input) {
  return host::append_banks({data, size}, drawings);
}

bool table_input(
    const double* knots,
    unsigned count,
    unsigned length,
    unsigned mode,
    unsigned first,
    unsigned last
) KNF_EXPORT(table_input) {
  host::table_source source;
  if (!source.read(knots, count, length, mode)) {
    return false;
  }
  auto plan = std::make_shared<const wavetable::preparation>(
      source.rows, table_mode(mode), nullptr, table_group{first, last}
  );
  if (!plan->valid()) {
    return false;
  }
  drawings.push_back(std::move(plan));
  return true;
}

const char* check_edit() KNF_EXPORT(check_edit) {
  const std::string_view data(bytes.data(), bytes.size());
  return document::snapshot(data, decoded, false, {.supplied = drawings}).error;
}

const float* samples(const char* key, unsigned length) KNF_EXPORT(samples) {
  const auto found = decoded.find(std::string_view{key, length});
  return found == decoded.end() ? nullptr : found->second->audio.data();
}

void release_samples() KNF_EXPORT(release_samples) {
  decoded.clear();
  drawings.clear();
}
