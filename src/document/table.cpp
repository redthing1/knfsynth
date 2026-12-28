#include "document/reader.hpp"
#include <algorithm>

namespace knf::document::detail {

wavetable::preparation cycles(reader& r, value data, const drawing_data* previous) {
  constexpr auto reason = "Invalid wavetable cycle";
  std::vector<wavetable::point> frames;
  std::vector<wavetable::row> rows;
  frames.reserve(limits::frames);

  const auto read_row = [&](double at, value points) {
    const auto start = frames.size();
    r.list(points, limits::frames - unsigned(start), reason, [&](value item) {
      const auto samples = get(item, "samples");
      if (!r.check(yyjson_arr_size(samples) == limits::cycle_samples, reason)) {
        return;
      }
      auto& frame = frames.emplace_back();
      frame.at = r.number(get(item, "at"), reason);
      unsigned i = 0;
      r.list(samples, limits::cycle_samples, reason, [&](value n) {
        const double level = r.number(n, reason);
        if (r.check(level * level <= limits::cycle_samples * 1.00001, reason)) {
          frame.samples[i++] = float(level);
        }
      });
    });
    rows.push_back({at, std::span(frames).subspan(start)});
  };

  auto mode = table_mode::linear;
  if (yyjson_is_arr(data)) {
    read_row(0, data);
  } else {
    const auto name = string(get(data, "blend"));
    const auto* found = std::ranges::find(catalog::table_modes, name);
    if (r.check(found != std::end(catalog::table_modes), "Invalid wave blend")) {
      mode = table_mode(found - catalog::table_modes);
      r.list(get(data, "rows"), limits::frames, reason, [&](value row) {
        read_row(r.number(get(row, "at"), reason), get(row, "frames"));
      });
    }
  }
  const auto* old = std::get_if<drawing_ptr<wavetable>>(previous);
  return wavetable::preparation(rows, mode, old ? old->get() : nullptr);
}

} // namespace knf::document::detail
