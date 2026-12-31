#include "knf/dsp/contour.hpp"
#include "knf/dsp/signal.hpp"

namespace knf::signal {

double contour_position(double travel, double start, contour_mode mode) noexcept {
  if (travel >= 0 && travel <= 1) {
    return travel;
  }
  if (mode != contour_mode::loop && mode != contour_mode::bounce) {
    return travel < 0 ? 0 : 1;
  }

  const double width = 1 - start;
  const double turns = (travel - 1) / width;
  if (mode == contour_mode::bounce) {
    return start + width * std::abs(2 * fraction(.5 * turns) - 1);
  }
  return start + width * fraction(turns);
}

namespace {
using points = std::span<const contour_shape::point>;

double read(points path, double initial, double final, double t) noexcept {
  if (t <= 0) {
    return initial;
  }
  if (t >= path.back().at) {
    return final;
  }

  const auto end = std::ranges::lower_bound(path, t, {}, &contour_shape::point::at);
  const bool first = end == path.begin();
  const double begin = first ? 0 : (end - 1)->at;
  const double from = first ? initial : (end - 1)->level;
  const double to = end + 1 == path.end() ? final : end->level;
  const double progress = (t - begin) / (end->at - begin);
  const double portion = end->bend == 0 ? progress : bend(progress, factor(end->bend));
  return from + (to - from) * portion;
}
} // namespace

double contour_level(const contour_shape& shape, double at, contour_mode mode) noexcept {
  // a forward loop shares its last height with the loop entrance.
  const auto end = mode == contour_mode::loop ? shape.loop : shape.held.size() - 1;
  return read(
      points(shape.held).subspan(1), shape.held.front().level, shape.held[end].level, at
  );
}

double contour(
    const control_values& m, const contour_shape& shape, double held_ms, double release_ms
) noexcept {
  if (held_ms < 0) {
    return 0;
  }
  // both clocks stop at key up, including when the host tempo changes.
  if (m.lift()) {
    release_ms = 0;
  }
  if (release_ms >= m.r()) {
    return shape.release.back().level;
  }

  const auto mode = contour_mode(unsigned(m.mode()));
  const double at = contour_position(held_ms / m.time(), shape.held[shape.loop].at, mode);
  const double level = contour_level(shape, at, mode);
  if (release_ms <= 0) {
    return level;
  }

  const double release = release_ms / m.r();
  return read(shape.release, level, shape.release.back().level, release);
}
} // namespace knf::signal
