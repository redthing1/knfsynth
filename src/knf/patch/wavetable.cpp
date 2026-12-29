#include "knf/patch/table/plan.hpp"
#include "knf/patch/table/spectrum.hpp"

#include <algorithm>
#include <cmath>

namespace knf {
wavetable::wavetable(std::span<const point> input, const wavetable* previous, table_group group)
    : wavetable(std::array{row{0, input}}, mode::linear, previous, group) {}

wavetable::wavetable(
    std::span<const row> input, mode m, const wavetable* previous, table_group group
)
    : wavetable(preparation(input, m, previous, group).complete()) {}

wavetable::preparation::preparation(
    std::span<const row> input, mode m, const wavetable* previous, table_group group
)
    : result(m) {

  table::inventory old;
  if (previous) {
    old.mode = previous->kind;
    old.group = previous->planes.group;
    old.frames.reserve(previous->size());
    for (const auto& path : previous->paths) {
      for (unsigned i = path.start; i < path.end; ++i) {
        old.frames.push_back({&previous->frames[i].wave->original, i == path.start});
      }
    }
  }
  const auto changes = table::plan(input, m, old, group);
  if (changes.empty()) {
    return;
  }

  const unsigned size = unsigned(changes.front().input->samples.size());
  result.planes = layout(size, group);
  units = std::max(1u, size / limits::cycle_samples);
  result.frames.reserve(changes.size());
  result.paths.reserve(input.size());
  jobs.reserve(changes.size());

  // hold every input required by the delayed transforms. the caller may
  // retire the previous graph or mutate its editor buffers immediately.
  for (const auto& [point, y, reuse, incoming] : changes) {
    const auto index = result.size();
    if (result.paths.empty() || y != result.paths.back().at) {
      result.paths.push_back({y, index, index});
    }
    ++result.paths.back().end;
    if (incoming == table::edge::reuse) {
      result.frames.back().correction = previous->frames[reuse - 2].correction;
    }
    result.frames.push_back(
        {point->at, reuse ? previous->frames[reuse - 1].wave : nullptr, {}}
    );
    if (!reuse || incoming == table::edge::build) {
      jobs.push_back({index, incoming == table::edge::build, reuse ? cycle{} : point->samples});
    }
  }
}

void wavetable::preparation::advance() {
  if (done()) {
    return;
  }
  auto& job = jobs[next++];
  auto& target = result.frames[job.index];
  if (!job.samples.empty()) {
    target.wave = std::make_shared<const frame>(
        std::move(job.samples), result.kind == mode::aligned, result.planes
    );
  }
  if (job.connect) {
    auto& from = result.frames[job.index - 1];
    from.correction =
        table::make_curve(from.wave->original, target.wave->original, result.planes);
  }
}

wavetable wavetable::preparation::complete() && {
  while (!done()) {
    advance();
  }
  for (const auto& key : result.frames) {
    result.highest = std::max(result.highest, key.wave->highest);
  }
  return std::move(result);
}

bool wavetable::matches(std::span<const row> input, mode m, table_group group) const noexcept {
  if (m != kind || group != planes.group || input.size() != paths.size()) {
    return false;
  }
  for (unsigned i = 0; i < paths.size(); ++i) {
    const auto& [at, start, end] = paths[i];
    const auto& r = input[i];
    if (r.at != at || r.points.size() != end - start) {
      return false;
    }
    for (unsigned j = start; j < end; ++j) {
      const auto& source = r.points[j - start];
      if (source.at != frames[j].at || !table::same(source.samples, frames[j].wave->original)) {
        return false;
      }
    }
  }
  return true;
}

double wavetable::height(unsigned i) const noexcept {
  const auto p = std::ranges::upper_bound(paths, i, {}, &path::start);
  return p[-1].at;
}

wavetable::range wavetable::across(double y) const noexcept {
  const auto right = std::ranges::upper_bound(paths, y, {}, &path::at);
  if (right == paths.begin()) {
    return {0, 0, 0, right->at};
  }
  const auto i = unsigned(right - paths.begin()) - 1;
  if (right == paths.end()) {
    return {i, i, right[-1].at, 1};
  }
  return {i, i + 1, right[-1].at, right->at};
}

wavetable::interval wavetable::at(double position, unsigned index) const noexcept {
  const auto& lane = paths[index];
  const auto begin = frames.begin() + lane.start;
  const auto end = frames.begin() + lane.end;
  const auto right =
      std::upper_bound(begin, end, position, [](double x, const key& k) { return x < k.at; });
  const auto fixed = [](const key& k, double first, double last) {
    return interval{k.wave->data.data(), nullptr, first, last, nullptr, k.wave->highest};
  };
  if (right == begin) {
    return fixed(*right, 0, right->at);
  }
  const auto& left = right[-1];
  const auto* wave = left.wave->data.data();
  if (right == end) {
    return fixed(left, left.at, 1);
  }
  if (kind == mode::step) {
    const double split = left.at + .5 * (right->at - left.at);
    if (position > split) {
      return fixed(*right, std::nextafter(split, right->at), right->at);
    }
    return fixed(left, left.at, split);
  }
  const auto highest = std::max(left.wave->highest, right->wave->highest);
  return {wave, right->wave->data.data(), left.at, right->at, left.correction.get(), highest};
}

} // namespace knf
