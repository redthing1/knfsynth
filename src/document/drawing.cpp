#include "document/reader.hpp"

#include <algorithm>

namespace knf::document::detail {
namespace {

void numbers(reader& r, value list, auto& dst, const char* reason) {
  if (!r.check(yyjson_arr_size(list) == dst.size(), reason)) {
    return;
  }
  unsigned i = 0;
  r.list(list, unsigned(dst.size()), reason, [&](value n) { dst[i++] = r.number(n, reason); });
}

repeat_grid rhythm(reader& r, value data) {
  constexpr auto reason = "Invalid repeat step";
  repeat_grid grid{};
  if (!r.check(yyjson_arr_size(data) == grid.size(), "Invalid repeat grid")) {
    return {};
  }
  unsigned i = 0;
  r.list(data, grid.size(), reason, [&](value entry) {
    auto& step = grid[i++];
    const auto action = string(get(entry, "action"));
    if (action == "rest") {
      step.action = articulation::rest;
    } else if (action == "tie") {
      step.action = articulation::tie;
    } else {
      r.check(action == "hit", reason);
    }

    if (const auto pick = get(entry, "pick")) {
      const auto name = string(pick);
      if (name == "all") {
        step.pick = key_order::chord;
      } else if (name == "last") {
        step.pick = key_order::last;
      } else {
        const auto rank = r.number(pick, reason);
        if (r.check(repeat_step::valid_rank(rank), reason)) {
          step.pick = int(rank);
        }
      }
    }

    const auto signed_step = [&](value field, unsigned limit) {
      const double n = r.number(field, reason);
      return r.check(std::trunc(n) == n && std::abs(n) <= limit, reason) ? int(n) : 0;
    };
    step.pitch = signed_step(get(entry, "pitch"), limits::repeat_shift);
    if (const auto offset = get(entry, "offset")) {
      step.offset = signed_step(offset, limits::repeat_offset);
    }
    step.gate = r.integer(get(entry, "gate"), 100, reason);
    step.accent = r.integer(get(entry, "accent"), 127, reason);
    if (const auto holds = get(entry, "holds")) {
      step.holds = read_holds(r, holds);
    }
  });
  return grid;
}

contour_shape contour(reader& r, value data) {
  constexpr auto reason = "Invalid contour";
  contour_shape shape;
  shape.loop = r.integer(get(data, "loop"), limits::frames - 1, reason);
  auto read = [&](const char* key, auto& points) {
    r.list(get(data, key), limits::frames, reason, [&](value item) {
      auto& point = points.emplace_back();
      point.at = r.number(get(item, "at"), reason);
      point.level = r.number(get(item, "level"), reason);
      if (auto bend = get(item, "bend")) {
        point.bend = r.number(bend, reason);
      }
    });
  };
  read("held", shape.held);
  read("release", shape.release);
  return shape;
}

partial_bank partials(reader& r, value data) {
  constexpr auto reason = "Invalid partial bank";
  partial_bank bank;
  r.list(get(data, "offsets"), limits::partials, reason, [&](value n) {
    bank.offsets.push_back(r.number(n, reason));
  });
  r.list(get(data, "group"), limits::partials, reason, [&](value n) {
    bank.group.push_back(std::uint8_t(r.integer(n, 1, reason)));
  });

  if (const auto rings = get(data, "rings")) {
    bank.rings.resize(bank.offsets.size());
    numbers(r, rings, bank.rings, reason);
  }

  r.list(get(data, "points"), limits::frames, reason, [&](value point) {
    auto& frame = bank.points.emplace_back();
    frame.at = r.number(get(point, "at"), reason);
    frame.levels.resize(bank.offsets.size());
    frame.phases.resize(bank.offsets.size());
    numbers(r, get(point, "levels"), frame.levels, reason);
    numbers(r, get(point, "phases"), frame.phases, reason);
  });
  return bank;
}

} // namespace

drawing_data drawing(reader& r, module_kind kind, value data, assets& media) {
  if (!media.drawings.empty()) {
    if (const auto ref = get(data, "ref")) {
      const auto index =
          r.integer(ref, unsigned(media.drawings.size() - 1), "Invalid drawing reference");
      return media.drawings[index];
    }
  }

  switch (kind) {
  case module_kind::contour:
    return make_drawing(contour(r, data));
  case module_kind::repeat:
    return make_drawing(rhythm(r, data));
  case module_kind::table:
    return make_drawing(cycles(r, data, nullptr).complete());
  case module_kind::wave: {
    harmonic_frames frames{};
    constexpr auto reason = "Invalid harmonics";
    const auto count = yyjson_arr_size(data);
    if (!r.check(count == 2 || count == 3, reason)) {
      return {};
    }
    numbers(r, yyjson_arr_get(data, 0), frames.tones[0], reason);
    numbers(r, yyjson_arr_get(data, 1), frames.tones[1], reason);
    if (count == 3) {
      numbers(r, yyjson_arr_get(data, 2), frames.pace, reason);
    }
    return make_drawing(frames);
  }
  case module_kind::body: {
    mode_shape shape;
    if (yyjson_is_arr(data)) {
      numbers(r, data, shape.levels, "Invalid modes");
    } else {
      numbers(r, get(data, "levels"), shape.levels, "Invalid mode levels");
      numbers(r, get(data, "cents"), shape.cents, "Invalid mode tuning");
      numbers(r, get(data, "lengths"), shape.lengths, "Invalid mode lengths");
      if (const auto group = get(data, "group")) {
        numbers(r, group, shape.group, "Invalid mode group");
      }
    }
    return make_drawing(shape);
  }
  case module_kind::contact: {
    contact_pattern pattern;
    constexpr auto reason = "Invalid contact";
    r.list(data, limits::contacts, reason, [&](value item) {
      auto& point = pattern.points.emplace_back();
      if (const auto name = get(item, "name")) {
        r.check(named(name), reason);
      }
      for (const auto& field : catalog::contact_attributes) {
        const auto value = get(item, field.key);
        if (value || !field.optional) {
          point.*field.member = r.number(value, reason);
        }
      }
    });
    return make_drawing(std::move(pattern));
  }
  case module_kind::field: {
    noise_field field;
    constexpr auto reason = "Invalid noise field";
    r.list(data, limits::frames, reason, [&](value item) {
      auto& f = field.frames.emplace_back();
      f.at = r.number(get(item, "at"), reason);
      numbers(r, get(item, "bands"), f.bands, reason);
    });
    return make_drawing(std::move(field));
  }
  case module_kind::bank:
    return make_drawing(partials(r, data));
  case module_kind::convolve:
  case module_kind::take:
    return media.resolve(r, data);
  default:
    return {};
  }
}

} // namespace knf::document::detail

namespace knf::document {

drawing_data read_drawing(module_kind kind, std::string_view data, const recordings& media) {
  detail::json input(data);
  detail::assets files{media, {}};
  detail::reader r;
  auto shape = detail::drawing(r, kind, input.root(), files);
  if (r.error) {
    return {};
  }
  return shape;
}

} // namespace knf::document
