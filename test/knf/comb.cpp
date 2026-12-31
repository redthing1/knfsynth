#include "knf/dsp/effects/comb.hpp"
#include "check.hpp"
#include "knf/dsp/effects/effect.hpp"
#include "knf/dsp/effects/mesh.hpp"
#include "knf/dsp/signal.hpp"

#include <vector>

using namespace knf;
using namespace knf::dsp;

namespace {

template <class Effect = comb_state>
std::vector<float> excite(
    const control_values& m, double key, double rate, unsigned frames, unsigned outlet = 0
) {
  Effect comb;
  std::vector<float> result(frames);
  sample_block x{}, wet;
  std::array audio{&x}, tap{&wet};
  x[0] = .015625f;
  for (unsigned i = 0; i < frames; i += quantum) {
    const unsigned size = std::min(quantum, frames - i);
    comb.run(m, key, rate, {audio, {}, size, false, {outlet, tap}});
    const auto& output = outlet ? wet : x;
    for (unsigned j = 0; j < size; ++j) {
      result[i + j] = 64 * output[j];
    }
    x.fill(0);
  }
  return result;
}

void taps() {
  auto m = defaults(module_kind::comb);
  m[param::tune] = 375;
  m[param::ratio] = 1;
  m[param::feedback] = 0;
  m[param::tap] = -100;
  m[param::mix] = 0;
  const auto dry = excite(m, 72, 48000, 192);
  CHECK(dry[0] == 1 && dry[64] == 0);
  const auto wet = excite(m, 72, 48000, 192, 1);
  CHECK(wet[0] == .5 && wet[64] == -.5 && wet[128] == 0);

  m[param::mix] = 100;
  m[param::ratio] = 2;
  m[param::tap] = 100;
  m[param::damp] = 0;
  m[param::feedback] = -50;
  const auto split = excite(m, 72, 48000, 192);
  CHECK(split[0] == .5 && split[32] == .5);
  CHECK(std::abs(split[64] + .25) < 1e-6 && std::abs(split[96] + .25) < 1e-6);
  CHECK(std::abs(split[128] - .125) < 1e-6);
}

// measure the complete loop after it settles, including any folds
// or subharmonics that are absent from a single pass through the drive.
double distortion(double hz, double drive) {
  auto m = defaults(module_kind::comb);
  m[param::tune] = 300;
  m[param::tap] = m[param::damp] = 0;
  m[param::feedback] = 88;
  m[param::loop_drive] = drive;

  comb_state comb;
  sample_block audio{};
  std::array block{&audio};
  constexpr unsigned window = 4800;
  const double step = signal::tau * hz / 48000;
  std::complex<double> tone{};
  double energy = 0;
  for (unsigned at = 0; at < window * 4; at += quantum) {
    for (unsigned j = 0; j < quantum; ++j) {
      audio[j] = float(.16 * std::sin(step * (at + j)));
    }
    comb.run(m, 60, 48000, {block, {}, quantum, true});
    if (at >= window * 3) {
      for (unsigned j = 0; j < quantum; ++j) {
        const double sample = audio[j];
        energy += sample * sample;
        tone += sample * std::polar(1., step * (at + j));
      }
    }
  }
  CHECK(comb.take_drive() > 0 && comb.take_drive() == 0);
  const double fundamental = 2 * std::norm(tone) / window;
  return std::sqrt(std::abs(energy / fundamental - 1));
}

void drive() {
  auto m = defaults(module_kind::comb);
  m[param::tune] = 300;
  m[param::ratio] = 2;
  m[param::feedback] = 80;
  m[param::damp] = 0;
  const auto clean = excite(m, 60, 48000, 480);
  m[param::loop_drive] = 30;
  const auto driven = excite(m, 60, 48000, 480);
  CHECK(std::equal(clean.begin(), clean.begin() + 160, driven.begin()));
  CHECK(driven[160] > 0 && driven[160] < clean[160] * .98);

  CHECK(distortion(300, 14) > .08);
  CHECK(distortion(8400, 14) < .002);
  CHECK(distortion(17400, 30) < .001);
}

void compare(const auto& filter, const std::vector<float>& impulse, double rate, double pitch) {
  for (double hz : {71., pitch / 2, pitch, pitch * 2, 3249., .41 * rate}) {
    std::complex<double> value{};
    for (unsigned i = 0; i < impulse.size(); ++i) {
      value += double(impulse[i]) * std::polar(1., -signal::tau * hz * i / rate);
    }
    const auto expected = filter.response(hz / rate);
    CHECK(std::abs(value - expected) < 2e-5 * (1 + std::abs(expected)));
  }
}

void response(double rate, double feedback, double stretch = 0) {
  auto m = defaults(module_kind::comb);
  m[param::tune] = 293.66477;
  m[param::ratio] = 2.65;
  m[param::mix] = 71;
  m[param::tap] = -65;
  m[param::feedback] = feedback;
  m[param::stretch] = stretch;
  m[param::damp] = 63;

  const comb_tuning t(m, 65, rate);
  const comb_filter filter(t);
  const auto impulse = excite(m, 65, rate, unsigned(.4 * rate));
  const double pitch = rate / t.period;
  compare(filter, impulse, rate, pitch);
}

void stretched_teeth(double rate) {
  auto m = defaults(module_kind::comb);
  m[param::tap] = 0;
  m[param::tune] = 250;
  m[param::stretch] = 100;

  for (double sign : {1., -1.}) {
    m[param::feedback] = sign * 100;
    const unsigned first = sign < 0 ? 1 : 2;
    for (double key : {48., 60., 72., 120.}) {
      for (double damp : {0., 100.}) {
        m[param::damp] = damp;
        const comb_tuning t(m, key, rate);
        const comb_filter f(t);
        const double root = f.tooth(first);
        CHECK(std::abs(root * t.ring_period() - 1) < 1.e-6);
        if (key == 60 && !damp) {
          CHECK(f.tooth(3 * first) > 3.1 * root);
        }

        double previous = f.tooth(0);
        CHECK(previous == 0);
        for (unsigned i = 1; i <= unsigned(t.period) + 1; ++i) {
          const double at = f.tooth(i);
          CHECK(at > previous && at <= .5);
          if (at == .5) {
            break;
          }
          // a peak or dip falls wherever the return is purely real.
          const auto loop = 1. - 1. / f.response(at);
          CHECK(std::abs(loop.imag()) < 2.e-5);
          previous = at;
        }
        CHECK(f.tooth(unsigned(t.period) + 1) == .5);
      }
    }
  }
}

void bend_note() {
  auto m = defaults(module_kind::comb);
  m[param::tune] = 250;
  m[param::tap] = m[param::damp] = 0;

  for (double sign : {1., -1.}) {
    m[param::feedback] = sign * 100;
    comb_state steady, bent;
    sample_block a, b;
    std::array plain{&a}, moving{&b};
    const double period = sign < 0 ? 384. : 192.;
    double previous = 0, peak = 0, jump = 0;
    // drive the fundamental into a long, undamped ring, then jump
    // to full stretch and back. look for a step as the delay switches.
    for (unsigned n = 0; n < 800; ++n) {
      for (unsigned i = 0; i < quantum; ++i) {
        a[i] = n < 180 ? float(.0002 * std::cos(signal::tau * (n * quantum + i) / period)) : 0;
      }
      b = a;
      m[param::stretch] = 0;
      steady.run(m, 60, 48000, {plain, {}, quantum, false});
      m[param::stretch] = (n >= 240 && n < 512) ? 100 : 0;
      bent.run(m, 60, 48000, {moving, {}, quantum, false});
      for (unsigned i = 0; i < quantum; ++i) {
        if (n < 240 || (n == 240 && !i)) {
          CHECK(a[i] == b[i]);
        }
        const double difference = b[i] - a[i];
        peak = std::max(peak, std::abs(double(a[i])));
        jump = std::max(jump, std::abs(difference - previous));
        previous = difference;
      }
    }
    CHECK(peak > .001 && jump < .01 * peak);
  }
}

void decay_across_keys() {
  auto m = defaults(module_kind::comb);
  m[param::tune] = 200;
  m[param::tap] = m[param::damp] = 0;
  m[param::even] = 1;

  // all five pitches divide the sample rate and complete whole cycles in 400 ms.
  for (double sign : {1., -1.}) {
    m[param::feedback] = comb_decay(200, sign, 0).feedback_for(800);
    CHECK(sign * m.feedback() > 0);
    for (double key : {36., 48., 60., 72., 84.}) {
      const auto impulse = excite(m, key, 48000, 19201);
      CHECK(std::abs(impulse.back() - std::sqrt(.001)) < 1e-6);
    }
  }

  // high-frequency losses count toward the decay measured at the first peak.
  const double feedback = comb_decay(200, -1, 35).feedback_for(800);
  CHECK(std::abs(comb_decay(200, feedback, 35).milliseconds() - 800) < 1e-6);
  CHECK(comb_decay(200, 0, 35).milliseconds() == 0);
}

void change_pitch() {
  auto m = defaults(module_kind::comb);
  comb_state comb;
  sample_block left{}, right{};
  std::array audio{&left, &right};
  m[param::feedback] = 100;
  m[param::damp] = 0;
  for (unsigned b = 0; b < 600; ++b) {
    m[param::tune] = (b / 41) % 2 ? 6000 : 24;
    m[param::ratio] = 1 + (b % 8);
    m[param::loop_drive] = (b / 13) % 2 ? 30 : 0;
    const unsigned channels = b < 10 ? 1 : 2;
    left.fill(.48f);
    right = left;
    comb.run(m, 60, 48000, {std::span(audio).first(channels), {}, quantum, false});
    for (unsigned i = 0; i < quantum; ++i) {
      CHECK(std::isfinite(left[i]) && std::abs(left[i]) < 4);
      if (channels == 2) {
        CHECK(left[i] == right[i]);
      }
    }
  }

  comb.reset();
  left.fill(0);
  right.fill(0);
  comb.run(m, 60, 48000, {audio, {}, quantum, false});
  CHECK(left == sample_block{} && left == right);
}

void mesh_pitches() {
  auto m = defaults(module_kind::mesh);
  m[param::tune] = 250;
  m[param::ratio_b] = 1.5;
  m[param::ratio_c] = 2.4;
  m[param::ratio_d] = 3.2;
  m[param::damp] = m[param::coupling] = m[param::mix] = 0;

  // each pitch returns half a cycle after the strike. listen to the
  // isolated wet outlet even with the insert fully dry.
  const auto wet = excite<mesh_state>(m, 60, 48000, 128, 1);
  const mesh_filter filter(m, 60, 48000);
  const unsigned arrivals[]{96, 64, 40, 30};
  for (unsigned i = 0; i < 4; ++i) {
    CHECK(filter.frequency(i, 48000) == 24000. / arrivals[i]);
    CHECK(wet[arrivals[i]] == .25f);
  }
  CHECK(wet[0] == 0 && wet[60] < 0);
  m[param::loop_drive] = 30;
  const auto driven = excite<mesh_state>(m, 60, 48000, 128, 1);
  CHECK(driven[30] == wet[30] && driven[60] > wet[60]);
  m[param::loop_drive] = 0;

  // with four identical delays the fully coupled reflection returns
  // to its starting direction every third trip. only Ring costs energy.
  m[param::tune] = 375;
  m[param::ratio_b] = m[param::ratio_c] = m[param::ratio_d] = 1;
  m[param::mix] = m[param::coupling] = 100;
  m[param::decay] = 800;
  for (const auto [key, period] : {std::pair{48, 128u}, {60, 64u}, {72, 32u}}) {
    const auto wet = excite<mesh_state>(m, key, 48000, 19201 + period);
    CHECK(wet[period] == 1);
    CHECK(wet[2 * period] < -.47 && wet[2 * period] > -.5);
    CHECK(std::abs(wet.back() - std::sqrt(.001)) < 2e-6);
  }
}

void mesh_pickups() {
  auto m = defaults(module_kind::mesh);
  m[param::mix] = 100;
  m[param::coupling] = 85;

  const auto impulse = [&](unsigned outlet) {
    return excite<mesh_state>(m, 60, 48000, 4096, outlet);
  };
  const auto a = impulse(2);
  const auto b = impulse(3);
  const auto c = impulse(4);
  const auto d = impulse(5);
  const auto full = impulse(0);

  m[param::pickup_a] = m[param::pickup_c] = 0;
  m[param::pickup_b] = 50;
  m[param::pickup_d] = 200;
  const auto edited = impulse(0);
  CHECK(impulse(2) == a);
  CHECK(impulse(5) == d);
  for (unsigned i = 0; i < full.size(); ++i) {
    CHECK(std::abs(full[i] - (a[i] + b[i] + c[i] + d[i])) < 2e-7);
    CHECK(std::abs(edited[i] - (.5 * b[i] + 2 * d[i])) < 2e-7);
  }
}

void mesh_response(double rate) {
  auto m = defaults(module_kind::mesh);
  m[param::tune] = 301.39;
  m[param::pickup_a] = 43;
  m[param::pickup_c] = 0;
  m[param::pickup_d] = 157;
  m[param::decay] = 140;
  m[param::damp] = 62;
  const auto pulse = excite<mesh_state>(m, 57, rate, unsigned(.39 * rate));
  const mesh_filter filter(m, 57, rate);
  compare(filter, pulse, rate, filter.frequency(0, rate));
}

void mesh_decay() {
  auto m = defaults(module_kind::mesh);
  m[param::mix] = 100;
  m[param::decay] = 680;
  m[param::damp] = 0;
  mesh_state mesh;
  sample_block x{};
  std::array audio{&x};

  // ask for the next pitch before the tap can get there. the gain
  // must follow the actual distance travelled on each trip.
  constexpr unsigned section = 4800 / quantum;
  std::array<double, 8> energy{};
  x[0] = .125f;
  for (unsigned n = 0; n < energy.size() * section; ++n) {
    m[param::tune] = (n / 8) % 2 ? 6000 : 24;
    mesh.run(m, 60, 48000, {audio, {}, quantum, false});
    for (double sample : x) {
      energy[n / section] += sample * sample;
    }
    x.fill(0);
  }
  const double tail = energy.back() / energy.front();
  CHECK(tail > 1e-8 && tail < 1e-5);
}

void mesh_motion() {
  auto m = defaults(module_kind::mesh);
  m[param::decay] = 8000;
  m[param::damp] = 0;
  mesh_state whole, split;
  sample_block left, right;
  std::array both{&left, &right};
  for (unsigned n = 0; n < 256; ++n) {
    m[param::tune] = (n / 23) % 2 ? 6000 : 24;
    m[param::ratio_b] = n % 3 ? 8 : 1;
    m[param::pickup_c] = n % 13 ? 0 : 200;
    m[param::coupling] = n % 5 ? 100 : 0;
    m[param::loop_drive] = (n / 19) % 2 ? 0 : 30;
    const unsigned count = n < 64 ? 1 : 2;
    const float x = n % 7 ? .51f : -.64f;
    left.fill(x);
    right.fill(n < 128 ? x : -x);
    whole.run(m, 60, 48000, {std::span(both).first(count), {}, quantum, false});

    // the right side inherits the mono history on widening. feeding
    // it a different signal later must not change the left side.
    sample_block mono;
    std::array channel{&mono};
    const auto at = 1 + n % (quantum - 1);
    unsigned start = 0;
    for (unsigned frames : {at, quantum - at}) {
      mono.fill(x);
      split.run(m, 60, 48000, {channel, {}, frames, false});
      for (unsigned i = 0; i < frames; ++i) {
        CHECK(left[start + i] == mono[i] && std::abs(mono[i]) < 4);
      }
      start += frames;
    }
    if (n >= 64 && n < 128) {
      CHECK(left == right);
    }
  }
}

} // namespace

void check_comb() {
  taps();
  drive();
  mesh_pitches();
  mesh_pickups();
  mesh_decay();
  mesh_motion();
  for (double rate : {44100., 48000., 96000.}) {
    response(rate, 83);
    response(rate, -83);
    response(rate, 83, 86);
    response(rate, -83, 86);
    stretched_teeth(rate);
    mesh_response(rate);
  }
  bend_note();
  decay_across_keys();
  change_pitch();
}
