#include "check.hpp"
#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/source.hpp"

#include <cmath>

using namespace knf;
using namespace knf::dsp;

namespace {
void check_response() {
  auto m = defaults(module_kind::osc);
  m[param::ratio] = 2;
  m[param::peak_ratio] = 3;
  constexpr double frequency = 1. / 128;
  const render_slice slice{48000, 187.5, 0, quantum};

  for (const double width : {.125, .5, 8.}) {
    m[param::peak_width] = width;
    for (const double gain : {-36., -9., 0., 18.}) {
      m[param::peak_gain] = gain;
      const peak_response response(m, frequency);

      // measure complete periods after the narrowest band has settled.
      for (unsigned harmonic : {1u, 3u, 4u, 24u}) {
        const double pitch = harmonic * frequency;
        source_peak filter;
        source_output out{};
        double power = 0, band = 0;
        for (unsigned block = 0; block < 130; ++block) {
          for (unsigned i = 0; i < quantum; ++i) {
            out.audio[i] = float(std::sin(signal::tau * pitch * (block * quantum + i)));
          }
          filter.render(m, slice, out, peak_route::band, block == 0);
          if (block >= 128) {
            for (unsigned i = 0; i < quantum; ++i) {
              power += out.audio[i] * out.audio[i];
              band += out.detail[i] * out.detail[i];
            }
          }
        }
        const double measured = 10 * std::log10(power / quantum);
        CHECK(std::abs(measured - response.decibels(pitch)) < .001);
        CHECK(std::abs(std::sqrt(band / quantum) - response.band_gain(pitch)) < 1.e-5);
        if (harmonic == 3) {
          CHECK(std::abs(measured - gain) < .001);
        }
      }
    }
  }

  m[param::peak_ratio] = 64;
  CHECK(peak_response(m, frequency).decibels(.25) == 0);
  CHECK(peak_response(m, frequency).band_gain(.25) == 0);
}

void check_automation() {
  auto m = defaults(module_kind::table);
  source_peak whole, pieces;
  std::array<float, quantum> input;
  for (unsigned i = 0; i < quantum; ++i) {
    input[i] = float(.5 * std::sin(i * .25));
  }
  const auto process = [&](source_peak& peak, unsigned offset, unsigned frames, bool fresh) {
    render_slice slice{48000, 330, 0, frames, offset, quantum - frames - offset};
    source_output out{};
    out.stereo = true;
    for (unsigned i = 0; i < frames; ++i) {
      const float x = input[i + offset];
      out.audio[i] = x;
      out.side[i] = .5f * x;
      out.detail[i] = -x;
      out.detail_side[i] = -.5f * x;
    }
    peak.render(m, slice, out, peak_route::group, fresh);
    return out;
  };

  for (unsigned block = 0; block < 48; ++block) {
    m[param::peak_gain] = block == 47 ? 0 : block % 2 ? -36 : 18;
    m[param::peak_ratio] = 1. + (block * 19) % 63;
    m[param::peak_width] = block % 2 ? .125 : 16;
    const auto reference = process(whole, 0, quantum, block == 0);
    unsigned offset = 0;
    for (unsigned end : {1u, 7u, 32u, 39u, quantum}) {
      const auto out = process(pieces, offset, end - offset, !block && !offset);
      for (unsigned i = 0; i < end - offset; ++i) {
        CHECK(std::abs(reference.audio[offset + i] - out.audio[i]) < 1e-6f);
        CHECK(out.side[i] == .5f * out.audio[i]);
        CHECK(out.detail[i] == -out.audio[i]);
        CHECK(out.detail_side[i] == -out.side[i]);
      }
      offset = end;
    }
  }
  CHECK(!whole.active() && !pieces.active());
}
} // namespace

void check_source_peak() {
  check_response();
  check_automation();
}
