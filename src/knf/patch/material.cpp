#include "knf/patch/material.hpp"

#include <algorithm>
#include <atomic>
#include <cmath>

namespace knf {

node_id recording::next_id() noexcept {
  static std::atomic<node_id> counter{1};
  return counter.fetch_add(1, std::memory_order_relaxed);
}

namespace {

bool within(const auto& values, double low, double high) noexcept {
  return std::all_of(values.begin(), values.end(), [=](double n) {
    return low <= n && n <= high;
  });
}

bool ordered(const auto& points) noexcept {
  if (points.empty() || points.size() > limits::frames) {
    return false;
  }

  double previous = -1;
  for (const auto& point : points) {
    if (!(point.at >= 0 && point.at > previous && point.at <= 1)) {
      return false;
    }
    previous = point.at;
  }
  return true;
}

bool valid(const contour_shape& shape) noexcept {
  const auto complete = [](const auto& points) {
    return ordered(points) && points.back().at == 1 &&
           std::ranges::all_of(points, [](const auto& point) {
             return point.level >= 0 && point.level <= 1 && point.bend >= -100 &&
                    point.bend <= 100;
           });
  };

  return shape.held.size() >= 2 && shape.loop < shape.held.size() - 1 && complete(shape.held) &&
         shape.held.front().at == 0 && complete(shape.release) && shape.release.front().at > 0;
}

bool valid(const partial_bank& bank) noexcept {
  const auto count = bank.group.size();
  if (!count || count > partial_bank::capacity || bank.offsets.size() != count) {
    return false;
  }
  constexpr double cents = limits::mode_cents;
  if (!within(bank.offsets, -cents, cents) || !within(bank.group, 0, 1) ||
      !ordered(bank.points)) {
    return false;
  }

  if (!bank.rings.empty()) {
    if (bank.rings.size() != count || !std::ranges::all_of(bank.rings, [](double t) {
          return t == 0 || (t >= 1 && t <= limits::partial_ring);
        })) {
      return false;
    }
  }
  for (const auto& point : bank.points) {
    if (point.levels.size() != count || point.phases.size() != count) {
      return false;
    }
    if (!within(point.levels, 0, 1) || !within(point.phases, -.5, .5)) {
      return false;
    }
  }
  return true;
}

bool valid(const contact_pattern& pattern) noexcept {
  if (pattern.points.empty() || pattern.points.size() > limits::contacts) {
    return false;
  }

  for (const auto& point : pattern.points) {
    for (const auto& field : catalog::contact_attributes) {
      const double value = point.*field.member;
      if (!(value >= field.minimum && value <= field.maximum) ||
          (field.discrete && std::trunc(value) != value)) {
        return false;
      }
    }
  }
  return true;
}

bool valid(const noise_field& field) noexcept {
  if (field.frames.size() < 2 || !ordered(field.frames)) {
    return false;
  }
  for (const auto& frame : field.frames) {
    if (!within(frame.bands, 0, 1)) {
      return false;
    }
  }
  return true;
}

bool valid(const repeat_grid& grid) noexcept {
  return std::ranges::all_of(grid, [](const repeat_step& item) {
    const auto* rank = std::get_if<int>(&item.pick);
    const auto* order = std::get_if<key_order>(&item.pick);
    if (rank && !repeat_step::valid_rank(*rank)) {
      return false;
    }
    if (order && *order != key_order::chord && *order != key_order::last) {
      return false;
    }

    constexpr int shift = limits::repeat_shift;
    constexpr int offset = limits::repeat_offset;
    return item.pitch >= -shift && item.pitch <= shift && item.offset >= -offset &&
           item.offset <= offset && item.gate >= 1 && item.gate <= 100 && item.accent >= 1 &&
           item.accent <= 127 && item.action <= articulation::tie;
  });
}

bool valid(const mode_shape& shape) noexcept {
  constexpr double cents = limits::mode_cents;
  return within(shape.levels, 0, 1) && within(shape.cents, -cents, cents) &&
         within(shape.lengths, 1. / limits::mode_shorten, limits::mode_lengthen) &&
         std::ranges::all_of(shape.group, [](double v) { return v == 0 || v == 1; });
}

bool valid(const wavetable& table) noexcept {
  return table.size() > 0;
}

bool valid(const harmonic_frames& frames) noexcept {
  return within(frames.tones[0], 0, 1) && within(frames.tones[1], 0, 1) &&
         within(frames.pace, -1, 1);
}

template <typename T> const T* find(const drawing_data& data) noexcept {
  const auto* source = std::get_if<drawing_ptr<T>>(&data);
  return source ? source->get() : nullptr;
}

} // namespace

bool repeat_step::valid_rank(double rank) noexcept {
  return rank != 0 && std::abs(rank) <= limits::held_keys && std::trunc(rank) == rank;
}

template <typename T> checked_shape<T>::checked_shape(T&& shape) {
  if (valid(shape)) {
    value = std::make_shared<const T>(std::move(shape));
  }
}

template class checked_shape<contour_shape>;
template class checked_shape<partial_bank>;
template class checked_shape<noise_field>;
template class checked_shape<contact_pattern>;
template class checked_shape<repeat_grid>;
template class checked_shape<mode_shape>;
template class checked_shape<harmonic_frames>;
template class checked_shape<wavetable>;

bool valid_drawing(module_kind kind, const drawing_data& data) noexcept {
  switch (kind) {
  case module_kind::contour:
    return find<contour_shape>(data);
  case module_kind::repeat:
    return find<repeat_grid>(data);
  case module_kind::body:
    return find<mode_shape>(data);
  case module_kind::table:
    if (const auto* request = std::get_if<table_recipe>(&data)) {
      return *request && (*request)->valid();
    }
    return find<wavetable>(data);
  case module_kind::wave:
    return find<harmonic_frames>(data);
  case module_kind::bank:
    return find<partial_bank>(data);
  case module_kind::field:
    return find<noise_field>(data);
  case module_kind::contact:
    return find<contact_pattern>(data);
  case module_kind::convolve:
  case module_kind::take: {
    const auto* sample = find<recording>(data);
    return sample && std::isfinite(sample->rate) && sample->rate > 0;
  }
  default:
    return std::holds_alternative<std::monostate>(data);
  }
}

} // namespace knf
