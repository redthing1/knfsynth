#include "check.hpp"
#include "knf/dsp/sources/source.hpp"

#include <algorithm>
#include <cmath>

using namespace knf;
using namespace knf::dsp;

namespace {

const contact_pattern stroke_shape{
    {{0, 217, 60, .48, 14, 0, 11, 4, 1},
     {.271, 1320, -22, .14, 36, 650, -1, 7, 2},
     {.384, 4100, 18, .115, 17, 2230, 4, 5.2, 3},
     {2.26, 990, 9.1, 3.2, 57, 740, 5, 14.1, 4}}
};

void check_timing() {
  auto m = defaults(module_kind::contact);
  const contact_controls settings(m, 220, 1);
  auto point = stroke_shape.points.front();
  contact_shape original(point, settings, 48000);
  point.decay *= 5;
  contact_shape longer(point, settings, 48000);

  // extending a tail must leave the bend and its accumulated phase alone.
  for (unsigned i = 0; i < 500; ++i) {
    const double ms = .02 * i;
    CHECK(original.frequency(ms) == longer.frequency(ms));
    CHECK(original.cycles(ms) == longer.cycles(ms));
    const double change = original.cycles(ms + 1e-6) - original.cycles(ms - 1e-6);
    CHECK(std::abs(change * 5e8 - original.frequency(ms)) < .001);
  }
}

void check_stroke(double rate) {
  contact_source full, divided, selected;
  std::array<contact_source, 4> tapped;
  auto m = defaults(module_kind::contact);
  m[param::texture] = -27.5;
  source_output complete, fragment;
  trigger_events whole, split;
  complete.events = &whole;
  unsigned hits = 0;
  double peak = 0;

  for (unsigned block = 0; block < rate * .12; block += quantum) {
    m[param::touch] = 85 * std::cos(block * .006);
    m[param::pitch] = std::round(12 * std::sin(block * .001));
    m[param::stretch] = block < quantum * 5 ? .74 : 1.043;
    const render_slice slice{rate, 261, block * 1000. / rate, quantum};
    whole.clear();
    full.render(m, stroke_shape, slice, complete, 0);

    // live selection can change on a ringing note without changing the mix.
    const unsigned mask = block < rate * .01 ? 0b1010u : 0b1101u;
    sample_block sum{}, subset{};
    for (unsigned i = 0; i < tapped.size(); ++i) {
      const unsigned bit = 1u << i;
      tapped[i].render(m, stroke_shape, slice, fragment, bit);
      CHECK(fragment.audio == complete.audio);
      for (unsigned j = 0; j < quantum; ++j) {
        sum[j] += fragment.detail[j];
        if (mask & bit) {
          subset[j] += fragment.detail[j];
        }
      }
    }
    CHECK(sum == complete.audio);
    selected.render(m, stroke_shape, slice, fragment, mask);
    CHECK(fragment.audio == complete.audio);
    CHECK(fragment.detail == subset);

    // an event elsewhere may end any host block. the noise and pressure
    // trajectories are still functions of the same physical clock.
    auto expected = whole.read();
    fragment.events = &split;
    for (unsigned j = 0; j < quantum; j += 13) {
      const unsigned n = std::min(quantum - j, 13u);
      const render_slice piece{
          rate, slice.hz, (block + j) * 1000. / rate, n, j, quantum - j - n
      };
      split.clear();
      divided.render(m, stroke_shape, piece, fragment, 0);
      for (const auto& event : split.read()) {
        CHECK(!expected.empty());
        CHECK(event.frame + j == expected.front().frame);
        CHECK(event.row == expected.front().row);
        CHECK(event.strength == expected.front().strength);
        expected = expected.subspan(1);
        ++hits;
      }
      for (unsigned k = 0; k < n; ++k) {
        const double value = complete.audio[k + j];
        CHECK(std::abs(fragment.audio[k] - value) < 1e-6);
        peak = std::max(peak, std::abs(value));
      }
    }
    fragment.events = nullptr;
    CHECK(expected.empty());
  }
  CHECK(hits == stroke_shape.points.size());
  CHECK(peak > .1);
  CHECK(std::ranges::all_of(complete.audio, [](float value) { return value == 0; }));
}

void check_spacing() {
  auto pattern = stroke_shape;
  pattern.points[1].at = 6;
  pattern.points[2].at = 17;
  pattern.points[3].at = 1;

  // at 2 ms, halve the waits to 6 and 17. at 6 ms the last hit is
  // still 3.5 ms away. quadrupling that wait places it at 20 ms.
  auto placed = pattern;
  placed.points[1].at = 4;
  placed.points[2].at = 20;

  const auto base = defaults(module_kind::contact);
  auto spaced = base;
  contact_source changing, reference;
  source_output a, b;
  trigger_events events;
  a.events = &events;
  std::array<unsigned, 4> starts{};
  unsigned count = 0;
  for (unsigned frame = 0; frame < 4800; frame += 16) {
    const render_slice slice{48000, 220, frame / 48., 16};
    spaced[param::spacing] = frame < 96 ? 1 : frame < 288 ? .5 : 2;
    events.clear();
    changing.render(spaced, pattern, slice, a, 0);
    reference.render(base, placed, slice, b, 0);
    for (const auto& event : events.read()) {
      starts[event.row] = frame + event.frame;
      ++count;
    }
    for (unsigned j = 0; j < slice.frames; ++j) {
      CHECK(a.audio[j] == b.audio[j]);
    }
  }
  CHECK(count == 4);
  CHECK((starts == std::array<unsigned, 4>{0, 192, 960, 48}));
}

void check_overlapping_edits(double rate) {
  contact_source changing, original;
  auto m = defaults(module_kind::contact);
  source_output a, b;
  const contact_pattern silent{{{.level = 0}}};
  for (unsigned block = 0; block < .04 * rate; block += quantum) {
    const render_slice slice{rate, 220, block * 1000. / rate, quantum};
    original.render(m, stroke_shape, slice, a, 0);
    auto edit = m;
    if (block) {
      edit[param::texture] = 23;
    }
    changing.render(edit, block ? silent : stroke_shape, slice, b, 0);
    CHECK(a.audio == b.audio);
  }

  // the next strike, including a reused voice slot, takes the new drawing.
  changing.render(m, silent, {rate, 220, 0, quantum}, b, 0);
  CHECK(std::ranges::all_of(b.audio, [](float value) { return value == 0; }));
}

void check_rake(double rate) {
  auto m = defaults(module_kind::contact);
  m[param::clock] = 1;
  auto pattern = stroke_shape;
  // Deliberately out of order. The hand sees rows 1, 3, 0, 2.
  pattern.points[0].at = 56;
  pattern.points[1].at = 0;
  pattern.points[2].at = 100;
  pattern.points[3].at = 21;
  const auto check = [&](unsigned direction) {
    m[param::direction] = direction;
    contact_source whole, fragments;
    source_output a, b;
    trigger_events events, partial;
    a.events = &events;
    b.events = &partial;
    unsigned time = 0;
    hit_counts all, pieces;
    std::array<unsigned, 3> turns{};
    const auto play = [&](double position, std::initializer_list<unsigned> order) {
      const unsigned side = position > m.seek() ? 1 : 2;
      m[param::seek] = position;
      const render_slice slice{rate, 261, time * 1000. / rate, quantum};
      events.clear();
      whole.render(m, pattern, slice, a, 0b0110);
      events.number_from(all);
      CHECK(events.read().size() == order.size());
      unsigned j = 0;
      for (auto row : order) {
        const auto& event = events.read()[j++];
        CHECK(event.row == row);
        CHECK(event.index(0) == ++turns[0]);
        CHECK(event.index(side) == ++turns[side]);
        CHECK(event.index(3 - side) == 0);
      }

      // Splitting one control interval must preserve the sweep's timing,
      // its dynamic accent and the tails of the previous stroke.
      unsigned hit = 0;
      for (unsigned i = 0; i < quantum; i += 13) {
        const auto n = std::min(13u, quantum - i);
        const render_slice piece{rate, 261, (time + i) * 1000. / rate, n, i, quantum - i - n};
        partial.clear();
        fragments.render(m, pattern, piece, b, 0b0110);
        partial.number_from(pieces);
        for (const auto& e : partial.read()) {
          CHECK(hit < order.size());
          const auto& expected = events.read()[hit++];
          CHECK(e.row == expected.row && e.frame + i == expected.frame);
          CHECK(e.index(0) == expected.index(0));
          CHECK(e.index(side) == expected.index(side));
          CHECK(e.strength == expected.strength);
        }
        for (unsigned k = 0; k < n; ++k) {
          CHECK(std::abs(a.audio[i + k] - b.audio[k]) < 2e-6f);
          CHECK(std::abs(a.detail[i + k] - b.detail[k]) < 2e-6f);
        }
      }
      CHECK(hit == order.size());
      time += quantum;
    };

    play(0, {});
    play(0, {});
    if (direction != 2) {
      play(100, {1, 3, 0, 2});
    } else {
      play(100, {});
    }
    play(100, {});
    if (direction != 1) {
      play(0, {2, 0, 3, 1});
    } else {
      play(0, {});
    }
    // A rapid zigzag can revisit a ridge while both attacks still ring.
    if (!direction) {
      play(34, {1, 3});
      play(15, {3});
      play(75, {3, 0});
      play(0, {0, 3, 1});
      for (int turn = 0; turn < 4; ++turn) {
        play(100, {1, 3, 0, 2});
        play(0, {2, 0, 3, 1});
      }
    }
    for (unsigned i = 0; i < rate * .073; i += quantum) {
      play(0, {});
    }
    CHECK(std::ranges::all_of(a.audio, [](float y) { return y == 0; }));
    play(5.8, {});
    play(6.3, {});
    play(5.7, {});
    if (direction != 2) {
      play(8, {1});
    } else {
      play(8, {});
    }
    play(6.1, {});
    play(5.9, {});
    play(6.3, {});
    if (direction != 1) {
      play(5, {1});
    } else {
      play(5, {});
    }
  };
  check(0);
  check(1);
  check(2);
}

} // namespace

void check_contact() {
  check_timing();
  check_spacing();
  for (double rate : {8000., 22050., 44100., 48000., 96000., 192000., 384000.}) {
    check_stroke(rate);
    check_rake(rate);
    check_overlapping_edits(rate);
  }
}
