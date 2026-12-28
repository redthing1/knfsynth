#include "knf/patch/material.hpp"

#include <algorithm>
#include <cmath>

namespace knf {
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
  if (!within(bank.offsets, -1200, 1200) || !within(bank.group, 0, 1) ||
      !ordered(bank.points)) {
    return false;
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

template <typename T> const T* find(const drawing_data& data) noexcept {
  const auto* source = std::get_if<material_ptr<T>>(&data);
  return source ? source->get() : nullptr;
}

} // namespace

bool valid_drawing(module_kind kind, const drawing_data& data) noexcept {
  switch (kind) {
  case module_kind::contour: {
    const auto* shape = find<contour_shape>(data);
    return shape && valid(*shape);
  }
  case module_kind::repeat: {
    const auto* grid = find<repeat_grid>(data);
    return grid && std::all_of(grid->begin(), grid->end(), [](const repeat_step& item) {
             constexpr int shift = limits::repeat_shift;
             return item.pitch >= -shift && item.pitch <= shift && item.gate >= 1 &&
                    item.gate <= 100 && item.accent >= 1 && item.accent <= 127 &&
                    item.action <= articulation::tie;
           });
  }
  case module_kind::body: {
    const auto* weights = find<mode_levels>(data);
    return weights && within(*weights, 0, 1);
  }
  case module_kind::wave: {
    const auto* frames = find<harmonic_frames>(data);
    return frames && within((*frames)[0], 0, 1) && within((*frames)[1], 0, 1);
  }
  case module_kind::bank: {
    const auto* bank = find<partial_bank>(data);
    return bank && valid(*bank);
  }
  case module_kind::field: {
    const auto* field = find<noise_field>(data);
    return field && valid(*field);
  }
  case module_kind::take: {
    const auto* sample = find<recording>(data);
    return sample && std::isfinite(sample->rate) && sample->rate > 0;
  }
  default:
    return std::holds_alternative<std::monostate>(data);
  }
}

} // namespace knf
