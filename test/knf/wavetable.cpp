#include "check.hpp"
#include "knf/dsp/sources/table.hpp"

#include <cmath>

namespace {

using namespace knf;
using namespace knf::dsp;

double sample(const drawing_data& drawing, double x, double y, double phase, double step = 0) {
  auto values = defaults(module_kind::table);
  values[param::seek] = 100 * x;
  values[param::row] = 100 * y;
  table_position position{};
  double bend{};
  table_scan scan({values, drawing}, {48000, step * 48000, 0, 64}, step, {}, position, bend);
  return scan(phase, scan.at(0));
}

void legacy_cycles() {
  std::array<wavetable::point, 2> points{};
  points[1].at = 1;
  auto& a = points[0].samples;
  CHECK(a.size() == 256);
  for (unsigned i = 0; i < a.size(); ++i) {
    a[i] = float(std::sin(signal::tau * i / a.size()));
    points[1].samples[i] = -.5f * a[i];
  }

  CHECK(wavetable::from_period(a) == a);
  const auto drawing = make_drawing(wavetable(points));
  const auto& waves = drawing_as<wavetable>(drawing);
  CHECK(waves.matches(std::array{wavetable::row{0, points}}, table_mode::linear));
  for (unsigned i = 0; i < 257; ++i) {
    const double phase = i / 257.;
    const double expected = (1 - 1.5 * .3) * std::sin(signal::tau * phase);
    CHECK(std::abs(sample(drawing, .3, 0, phase) - expected) < 1e-5);
  }
}

void high_partials() {
  for (unsigned n : {64u, 128u, 256u, 512u, 1024u, 2048u}) {
    CHECK(wavetable::accepts(n));
    CHECK(!wavetable::accepts(n - 1));
  }
  CHECK(!wavetable::accepts(4096));

  std::array<wavetable::point, 2> points{};
  points[1].at = 1;
  auto& a = points[0].samples;
  a.resize(2048);
  CHECK(!wavetable(points).size());

  for (unsigned i = 0; i < a.size(); ++i) {
    a[i] = float(std::sin(signal::tau * 1023 * i / a.size()));
  }
  points[1].samples = a;
  for (auto& value : points[1].samples) {
    value = -value;
  }

  const std::array rows{wavetable::row{0, points}};
  const auto drawing = make_drawing(wavetable(rows, table_mode::spectral));
  CHECK(drawing_as<wavetable>(drawing).bandwidth() == 1023);
  CHECK(std::abs(sample(drawing, .5, 0, 0, .0003)) > .999);
  for (unsigned i = 0; i < 257; ++i) {
    const double phase = (i + .4) / 257;
    const double expected = std::sin(signal::tau * 1023 * phase);
    CHECK(std::abs(sample(drawing, 0, 0, phase, .0003) - expected) < 1e-5);
    CHECK(std::abs(sample(drawing, 0, 0, phase, .0005)) < 1e-5);
  }
}

void dense_surface() {
  std::vector<wavetable::point> points(256);
  std::array<wavetable::row, 16> rows{};
  for (unsigned i = 0; i < points.size(); ++i) {
    auto& point = points[i];
    point.at = (i % 16) / 15.;
    point.samples.resize(2048);
    for (unsigned j = 0; j < point.samples.size(); ++j) {
      point.samples[j] = float(.7 * signal::dice(2053 * i + j + 1) - .35);
    }
  }
  for (unsigned r = 0; r < rows.size(); ++r) {
    rows[r] = {r / 15., std::span(points).subspan(16 * r, 16)};
  }

  auto excess = std::vector<wavetable::row>(rows.begin(), rows.end());
  excess.back().at = .99;
  excess.push_back({1, std::span(points).first(1)});
  CHECK(!wavetable(excess, table_mode::linear).size());

  const auto drawing = make_drawing(wavetable(rows, table_mode::spectral));
  const auto& grid = drawing_as<wavetable>(drawing);
  CHECK(grid.size() == 256 && grid.rows() == 16);
  const auto last = grid.bands().back();
  const auto stride = last.offset + last.length + wavetable::guard;
  std::size_t bytes = grid.size() * (stride + 2048) * sizeof(float);
  for (unsigned r = 0; r < rows.size(); ++r) {
    CHECK(!grid.at(1, r).second);
    CHECK(!grid.at(1, r).correction);
    for (unsigned i = 0; i < 15; ++i) {
      const auto* curve = grid.at(i / 15., r).correction;
      CHECK(curve && !curve->tail.empty());
      bytes += curve->data.size() * sizeof(float) + curve->tail.size() * sizeof(std::int16_t);
    }
    if (r) {
      const double a = rows[r - 1].at, b = rows[r].at;
      const auto read = [&](double y) { return sample(drawing, .357, y, .193); };
      CHECK(std::abs(read(.5 * (a + b)) - .5 * (read(a) + read(b))) < 2e-6);
    }
  }
  CHECK(bytes < 82 * 1024 * 1024);

  // editing the first frame of a row changes only its outgoing edge.
  points[16].samples[0] += .1f;
  wavetable::preparation edit(rows, table_mode::spectral, &grid);
  edit.advance();
  edit.advance();
  CHECK(edit.done());
  const auto updated = std::move(edit).complete();
  CHECK(updated.at(0, 1).first != grid.at(0, 1).first);
  CHECK(updated.at(0, 1).correction != grid.at(0, 1).correction);
  CHECK(updated.at(.99, 0).correction == grid.at(.99, 0).correction);
  CHECK(updated.at(.1, 1).correction == grid.at(.1, 1).correction);
}

} // namespace

void check_wavetable() {
  legacy_cycles();
  high_partials();
  dense_surface();
}
