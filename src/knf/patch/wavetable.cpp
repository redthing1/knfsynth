#include "knf/patch/table/spectrum.hpp"

#include <algorithm>
#include <cmath>

namespace knf {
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
  double y = -1;
  std::size_t count = 0;
  for (const auto& r : input) {
    if (r.points.empty() || !ordered(r.at, y) || r.points.size() > limits::frames - count) {
      return 0;
    }
    y = r.at;
    count += r.points.size();

    double x = -1;
    for (const auto& [at, wave] : r.points) {
      if (!ordered(at, x) || !bounded(wave)) {
        return 0;
      }
      x = at;
    }
  }
  return unsigned(count);
}

} // namespace

wavetable::wavetable(std::span<const point> input, const wavetable* previous)
    : wavetable(std::array{row{0, input}}, mode::linear, previous) {}

wavetable::wavetable(std::span<const row> input, mode m, const wavetable* previous)
    : wavetable(preparation(input, m, previous).complete()) {}

wavetable::preparation::preparation(
    std::span<const row> input, mode m, const wavetable* previous
)
    : result(m) {
  const unsigned count = count_frames(input);
  if (!count) {
    return;
  }

  result.frames.reserve(count);
  result.paths.reserve(input.size());
  if (!previous) {
    jobs.reserve(count);
  }

  const auto reuse = [&](const cycle& wave) -> std::shared_ptr<const frame> {
    if (previous && (previous->kind == mode::aligned) == (m == mode::aligned)) {
      for (const auto& old : previous->frames) {
        if (old.wave->original == wave) {
          return old.wave;
        }
      }
    }
    return {};
  };

  const auto edge = [&](const key& a, const key& b) -> const key* {
    if (a.wave && b.wave && previous && previous->kind == mode::spectral) {
      const auto& old = previous->frames;
      for (const auto& lane : previous->paths) {
        for (unsigned i = lane.start + 1; i < lane.end; ++i) {
          if (old[i - 1].wave == a.wave && old[i].wave == b.wave) {
            return &old[i - 1];
          }
        }
      }
    }
    return nullptr;
  };

  // each job owns its inputs. the previous patch and editor buffers may
  // disappear as soon as we return, before the first transform.
  auto& frames = result.frames;
  for (const auto& r : input) {
    const unsigned start = result.size();
    for (const auto& [at, wave] : r.points) {
      const unsigned index = result.size();
      frames.push_back({at, reuse(wave), {}});
      bool connect = m == mode::spectral && index > start;
      if (connect) {
        auto& from = frames[index - 1];
        if (const auto* source = edge(from, frames.back())) {
          from.correction = source->correction;
          connect = false;
        }
      }
      if (!frames.back().wave || connect) {
        jobs.push_back({index, connect, {}});
        if (!frames.back().wave) {
          jobs.back().samples = wave;
        }
      }
    }
    result.paths.push_back({r.at, start, result.size()});
  }
}

void wavetable::preparation::advance() {
  if (done()) {
    return;
  }
  const auto& job = jobs[next++];
  auto& target = result.frames[job.index];
  if (job.samples) {
    target.wave = std::make_shared<const frame>(*job.samples, result.kind == mode::aligned);
  }
  if (job.connect) {
    auto& from = result.frames[job.index - 1];
    from.correction = table::make_curve(from.wave->original, target.wave->original);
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

bool wavetable::matches(std::span<const row> input, mode m) const noexcept {
  if (m != kind || input.size() != paths.size()) {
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
      if (source.at != frames[j].at || source.samples != frames[j].wave->original) {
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
  if (right == begin) {
    return {right->wave->data.data(), nullptr, 0, right->at};
  }
  const auto& left = right[-1];
  const auto* wave = left.wave->data.data();
  if (right == end) {
    return {wave, nullptr, left.at, 1};
  }
  if (kind == mode::step) {
    const double split = left.at + .5 * (right->at - left.at);
    if (position > split) {
      return {right->wave->data.data(), nullptr, std::nextafter(split, right->at), right->at};
    }
    return {wave, nullptr, left.at, split};
  }
  return {wave, right->wave->data.data(), left.at, right->at, left.correction.get()};
}

} // namespace knf
