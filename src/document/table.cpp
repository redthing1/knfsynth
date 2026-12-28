#include "document/reader.hpp"
#include <algorithm>

namespace knf::document::detail {

constexpr auto reason = "Invalid wavetable cycle";

wavetable::cycle read_cycle(reader& r, value samples) {
  const auto count = yyjson_arr_size(samples);
  if (!r.check(count <= limits::table_samples && wavetable::accepts(unsigned(count)), reason)) {
    return {};
  }
  wavetable::cycle wave(count);
  unsigned i = 0;
  r.list(samples, unsigned(count), reason, [&](value n) {
    const double level = r.number(n, reason);
    if (r.check(level * level <= double(count) * 1.00001, reason)) {
      wave[i++] = float(level);
    }
  });
  return wave;
}

wavetable::preparation cycles(
    reader& r, value data, const drawing_data* previous, cycle_rows sources
) {
  std::vector<wavetable::point> frames;
  std::vector<wavetable::row> rows;
  frames.reserve(limits::table_frames);

  const auto read_row = [&](double at, value points) {
    const auto start = frames.size();
    r.list(points, limits::table_frames - unsigned(start), reason, [&](value item) {
      const auto samples = get(item, "samples");
      const double position = r.number(get(item, "at"), reason);
      if (sources.empty()) {
        frames.emplace_back(position, read_cycle(r, samples));
        return;
      }
      const auto index = yyjson_get_uint(samples);
      if (r.check(
              yyjson_is_uint(samples) && index < sources.size() && sources[index], reason
          )) {
        frames.emplace_back(position, *sources[index]);
      }
    });
    rows.push_back({at, std::span(frames).subspan(start)});
  };

  auto mode = table_mode::linear;
  table_group group;
  if (yyjson_is_arr(data)) {
    read_row(0, data);
  } else {
    if (auto span = get(data, "group")) {
      constexpr auto invalid = "Invalid harmonic group";
      constexpr auto maximum = limits::table_samples / 2 - 1;
      if (r.check(yyjson_arr_size(span) == 2, invalid)) {
        group.first = r.integer(yyjson_arr_get(span, 0), maximum, invalid);
        group.last = r.integer(yyjson_arr_get(span, 1), maximum, invalid);
        r.check(group.first && group.first <= group.last, invalid);
      }
    }
    const auto name = string(get(data, "blend"));
    const auto* found = std::ranges::find(catalog::table_modes, name);
    if (r.check(found != std::end(catalog::table_modes), "Invalid wave blend")) {
      mode = table_mode(found - catalog::table_modes);
      r.list(get(data, "rows"), limits::table_frames, reason, [&](value row) {
        read_row(r.number(get(row, "at"), reason), get(row, "frames"));
      });
    }
  }
  const auto* old = std::get_if<drawing_ptr<wavetable>>(previous);
  return wavetable::preparation(rows, mode, old ? old->get() : nullptr, group);
}

} // namespace knf::document::detail
