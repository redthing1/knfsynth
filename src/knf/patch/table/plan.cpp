#include "knf/patch/table/plan.hpp"

#include <bit>

namespace knf::table {

bool same(const wavetable::cycle& a, const wavetable::cycle& b) noexcept {
  if (a.empty() || a.size() != b.size() || a.front() != b.front()) {
    return false;
  }
  // an exact comparison of the stored bits vectorizes on both native and wasm.
  std::uint32_t difference = 0;
  for (unsigned i = 0; i < a.size(); ++i) {
    difference |= std::bit_cast<std::uint32_t>(a[i]) ^ std::bit_cast<std::uint32_t>(b[i]);
  }
  return difference == 0;
}

namespace {

// spectral interpolation can align peaks that were apart in the end
// frames. preserve that crest while bounding the energy of a full period.
bool bounded(const wavetable::cycle& samples) noexcept {
  double energy = 0;
  for (const double sample : samples) {
    energy += sample * sample;
  }
  return energy <= samples.size() * 1.00001;
}

bool ordered(double value, double previous) noexcept {
  return value >= 0 && value <= 1 && value > previous;
}

unsigned count_frames(std::span<const wavetable::row> input) noexcept {
  if (input.empty() || input.front().points.empty()) {
    return 0;
  }
  const auto samples = input.front().points.front().samples.size();
  if (samples > limits::table_samples || !wavetable::accepts(unsigned(samples))) {
    return 0;
  }
  double y = -1;
  std::size_t count = 0;
  for (const auto& r : input) {
    if (r.points.empty() || !ordered(r.at, y) ||
        r.points.size() > limits::table_frames - count) {
      return 0;
    }
    y = r.at;
    count += r.points.size();

    double x = -1;
    for (const auto& [at, wave] : r.points) {
      if (!ordered(at, x) || wave.size() != samples) {
        return 0;
      }
      x = at;
    }
  }
  return unsigned(count);
}

unsigned match(const inventory& old, const wavetable::cycle& wave, unsigned index) noexcept {
  if (index < old.frames.size() && same(*old.frames[index].samples, wave)) {
    return index + 1;
  }
  for (unsigned i = 0; i < old.frames.size(); ++i) {
    if (same(*old.frames[i].samples, wave)) {
      return i + 1;
    }
  }
  return 0;
}

} // namespace

std::vector<step> plan(
    std::span<const wavetable::row> rows,
    table_mode mode,
    const inventory& old,
    table_group group
) {
  const auto count = count_frames(rows);
  if (!count || !group.valid(unsigned(rows.front().points.front().samples.size()))) {
    return {};
  }
  std::vector<step> jobs;
  jobs.reserve(count);
  const bool compatible =
      old.group == group && (old.mode == table_mode::aligned) == (mode == table_mode::aligned);
  for (const auto& row : rows) {
    unsigned last = 0;
    for (const auto& point : row.points) {
      const unsigned reuse = compatible ? match(old, point.samples, unsigned(jobs.size())) : 0;
      if (!reuse && !bounded(point.samples)) {
        return {};
      }

      edge incoming = edge::none;
      if (mode == table_mode::spectral && &point != row.points.data()) {
        const bool linked = last && last + 1 == reuse && !old.frames[reuse - 1].first;
        incoming = old.mode == mode && linked ? edge::reuse : edge::build;
      }
      jobs.push_back({&point, row.at, reuse, incoming});
      last = reuse;
    }
  }
  return jobs;
}

} // namespace knf::table
