#include "document/reader.hpp"

#include <algorithm>

namespace knf::document::detail {
namespace {

constexpr auto alphabet() {
  constexpr text digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::array<unsigned char, 256> values{};
  values.fill(255);
  for (unsigned i = 0; i < digits.size(); ++i) {
    values[unsigned(digits[i])] = i;
  }
  return values;
}

constexpr auto table = alphabet();

// each four base64 characters are one signed little-endian 24-bit sample.
// decode directly into immutable playback storage, with no temporary pcm buffer.
bool decode(text pcm, std::vector<float>& output) {
  output.resize(pcm.size() / 4);
  for (auto& sample : output) {
    const unsigned a = table[static_cast<unsigned char>(pcm[0])];
    const unsigned b = table[static_cast<unsigned char>(pcm[1])];
    const unsigned c = table[static_cast<unsigned char>(pcm[2])];
    const unsigned d = table[static_cast<unsigned char>(pcm[3])];
    if ((a | b | c | d) > 63) {
      return false;
    }

    const unsigned low = a << 2 | b >> 4;
    const unsigned mid = (b & 15) << 4 | c >> 2;
    const unsigned high = (c & 3) << 6 | d;
    const unsigned bits = low | mid << 8 | high << 16;
    sample = float(int(bits ^ 0x800000) - 0x800000) / 8388608.f;
    pcm.remove_prefix(4);
  }
  return true;
}

} // namespace

bool asset_name(value id) {
  const auto name = string(id);
  return !name.empty() && name.size() <= limits::name &&
         std::all_of(name.begin(), name.end(), [](char c) {
           return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') ||
                  c == '_' || c == '-';
         });
}

void read_recordings(
    reader& r, value list, recordings& out, bool samples, const recordings* prior
) {
  constexpr auto reason = "Invalid recording";
  r.list(list, limits::parts * limits::chain * 6, reason, [&](value row) {
    const auto id = get(row, "id");
    const auto name = get(row, "name");
    const auto rate = r.integer(get(row, "rate"), limits::max_rate, reason);
    const auto pcm = string(get(row, "pcm"));
    if (!r.check(
            asset_name(id) && named(name) && !string(name).empty() && rate >= limits::min_rate,
            reason
        )) {
      return;
    }
    if (!r.check(
            pcm.size() >= 8 && pcm.size() % 4 == 0 &&
                pcm.size() <= rate * 4 * limits::recording_seconds,
            reason
        )) {
      return;
    }
    auto item = std::make_shared<recording>();
    item->rate = rate;
    // indexing needs valid references and base64, but no playback buffers.
    const auto valid =
        samples ? decode(pcm, item->audio)
                : std::ranges::all_of(pcm, [](unsigned char c) { return table[c] < 64; });
    if (!r.check(valid, reason)) {
      return;
    }

    // a full edit can replace one take while other readers are in flight.
    // share only the rows that still contain the same recording.
    recording_ptr take = std::move(item);
    if (prior && samples) {
      const auto old = prior->find(string(id));
      if (old != prior->end() && old->second->rate == rate &&
          old->second->audio == take->audio) {
        take = old->second;
      }
    }
    r.check(out.emplace(string(id), std::move(take)).second, "Duplicate recording");
  });
}

recording_ptr assets::resolve(reader& r, value item) {
  const auto id = get(item, "id");
  if (!r.check(yyjson_obj_size(item) == 1 && asset_name(id), "Invalid sample")) {
    return {};
  }
  const auto at = available.find(string(id));
  if (!r.check(at != available.end(), "Missing recording")) {
    return {};
  }
  referenced.insert(string(id));
  return at->second;
}

} // namespace knf::document::detail

namespace knf::document {
const char* collect(std::string_view data, recordings& destination) {
  detail::json input(data);
  detail::reader decoder;
  recordings result;
  detail::read_recordings(decoder, input.root(), result, true);
  if (!decoder.error) {
    destination = std::move(result);
  }
  return decoder.error;
}
} // namespace knf::document
