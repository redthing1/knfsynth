#include "knf/math/spectrum.hpp"
#include "check.hpp"
#include "knf/player/insert_history.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <numbers>

using namespace knf;

namespace {

unsigned peak(const spectrum::trace& trace, double hz, double amplitude) {
  const auto at = std::max_element(trace.begin(), trace.end());
  const unsigned point = unsigned(at - trace.begin());
  CHECK(std::abs(spectrum::frequency(point) / hz - 1) < .014);
  CHECK(std::abs(*at / amplitude - 1) < .015);
  return point;
}

void capture_slices() {
  player::insert_history history(8);
  history.select({4, 4});
  std::array<float, 32> data;
  dsp::sample_block l{1, 2, 3, 4, 5, 6}, r{-1, -2};
  history.begin(6);
  history.capture(true, std::array{&l}, 0, 6);
  history.capture(false, std::array{&l}, 0, 6);
  CHECK(history.copy_to(data) == 16);
  CHECK(data[1] == 0 && data[2] == 1 && data[15] == 6);

  // a short feedback path can supply several slices in one block.
  history.begin(4);
  history.capture(true, std::array{&l, &r}, 0, 2);
  history.capture(false, std::array{&r, &l}, 0, 2);
  history.capture(true, std::array{&r, &l}, 2, 2);
  CHECK(history.copy_to(data) == 32);
  CHECK(data[0] == 3 && data[4] == 1 && data[6] == -1);
  CHECK(data[12] == -1 && data[15] == 0);
  CHECK(data[20] == -1 && data[22] == 1 && data[28] == 1);

  history.begin(8);
  CHECK(!history.copy_to(data));
  history.capture(true, std::array{&l}, 0, 6);
  history.select({4, 7});
  CHECK(!history.copy_to(data));
}

} // namespace

void check_spectrum() {
  capture_slices();
  spectrum meter;
  std::array<float, spectrum::max_frames> input, output;
  for (double rate : {44100., 48000., 96000.}) {
    const unsigned n = spectrum::frames(rate);
    const auto measure = [&] {
      return meter.measure({input.data(), n}, {output.data(), n}, rate);
    };
    for (unsigned i = 0; i < n; ++i) {
      const double phase = 2 * std::numbers::pi * i / rate;
      input[i] = float(.3 + .8 * std::sin(125 * phase) + .12 * std::cos(250 * phase));
      output[i] = float(.2 * std::cos(250 * phase));
    }

    const auto pair = measure();
    const unsigned low = peak(pair.input, 125, .8);
    const unsigned high = peak(pair.output, 250, .2);
    CHECK(std::abs(pair.input_hz[low] - 125) < .3);
    CHECK(std::abs(pair.output_hz[high] - 250) < .3);
    CHECK(pair.output[low] < .001f);
    CHECK(std::abs(pair.input[high] - .12f) < .003f);
    CHECK(pair.input.front() < .001f);
    CHECK(pair.input[low - 1] > .6f && pair.input[low + 1] > .6f);

    std::array<float, 4 * spectrum::max_frames> packed{};
    std::copy_n(input.begin(), n, packed.begin());
    std::copy_n(output.begin(), n, packed.begin() + n);
    for (unsigned i = 0; i < n; ++i) {
      packed[i + 2 * n] = -input[i];
    }
    const auto stereo = meter.measure({packed.data(), 4 * n}, rate);
    peak(stereo.input, 125, .8);
    peak(stereo.output, 250, .2 / std::sqrt(2.));

    // a narrow peak between display points should retain its full level.
    for (unsigned i = 0; i < n; ++i) {
      input[i] = float(std::sin(2 * std::numbers::pi * 17251.5 * i / rate));
      output[i] = 0;
    }
    const auto bright = measure();
    const unsigned top = peak(bright.input, 17251.5, 1);
    CHECK(std::abs(bright.input_hz[top] - 17251.5) < .3);
    CHECK(*std::max_element(bright.output.begin(), bright.output.end()) < 1e-6f);

    // two different peaks in one column must not add as if they were one tone.
    for (unsigned i = 0; i < n; ++i) {
      const double t = 2 * std::numbers::pi * i / rate;
      packed[i] = float(std::sin(17251.5 * t));
      packed[i + 2 * n] = float(.85 * std::sin(17311.5 * t));
    }
    const auto separated = meter.measure({packed.data(), 4 * n}, rate);
    CHECK(std::abs(separated.input_hz[top] - 17251.5) < .3);
    CHECK(std::abs(separated.input[top] - .7071) < .01);

    input.fill(0);
    const auto silence = measure();
    CHECK(silence.input == spectrum::trace{});
    CHECK(silence.output == spectrum::trace{});
    CHECK(silence.input_hz == spectrum::trace{});
    CHECK(silence.output_hz == spectrum::trace{});
  }
}
