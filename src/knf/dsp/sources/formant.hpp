#pragma once

#include "knf/dsp/signal.hpp"
#include "knf/dsp/sources/oscillator.hpp"
#include "knf/dsp/sources/sampled_cycle.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <numbers>
#include <optional>

namespace knf::dsp {

// at full tracking the dial reads a harmonic. at zero it holds the
// frequency that harmonic would have at middle C.
inline double formant_scale(double tracking, double hz) noexcept {
  const double scale = signal::hz(60) / std::max(.001, hz);
  return tracking == 100 ? 1. : tracking == 0 ? scale : std::pow(scale, 1 - tracking * .01);
}

// the Fourier series of a repeating sine packet is a pair of mirrored
// Gaussian bands. the time and frequency views share the same parameters.
class formant_packet {
  static constexpr double skirt = 5.6; // bell amplitude below -136 dB
  static constexpr double fwhm = 2.3548200450309493;
  static constexpr double minimum_sigma = 2 / (3 * fwhm);
  static constexpr double shoulder = .45;
  static constexpr unsigned corrections = 3;
  double first{};
  std::array<double, corrections> trim{};

  static double bell(double x) noexcept {
    return std::exp(-.5 * x * x);
  }

  // squared sum of the positive harmonic amplitudes by Poisson summation.
  // narrow peaks need the small correction for their position between harmonics.
  double power() const noexcept {
    const double offset = centre / sigma;
    const double mirror = std::exp(-offset * offset);
    double sum = 1 - mirror;
    if (sigma < 1.6) {
      const double t = signal::pi * sigma;
      const double q = std::exp(-t * t);
      const double q4 = q * q * q * q;
      const double q9 = q4 * q4 * q;
      const double q16 = q4 * q4 * q4 * q4;
      const double c = signal::sine(centre + .25);
      const double c2 = 2 * c * c - 1;
      const double c3 = 2 * c * c2 - c;
      const double c4 = 2 * c2 * c2 - 1;
      sum += 2 *
             (q * (c - mirror) + q4 * (c2 - mirror) + q9 * (c3 - mirror) + q16 * (c4 - mirror));
    }
    return sum * std::numbers::inv_sqrtpi / (2 * sigma);
  }

  static double reject(double frequency) noexcept {
    return signal::smoothstep(signal::unit((frequency - shoulder) / (.49 - shoulder)));
  }

  double weight(double harmonic) const noexcept {
    constexpr double normal = std::numbers::sqrt2 / std::numbers::inv_sqrtpi;
    return (bell((harmonic - centre) / sigma) - bell((harmonic + centre) / sigma)) /
           (normal * sigma);
  }

  // leave only a bounded number of partials in the transition band.
  // subtract these from the time-domain wave before they can fold.
  double limit(double step) noexcept {
    const double edge = shoulder / std::max(1.e-12, step);
    const double last = std::floor(edge);
    const double high = edge - (edge - last) * reject((last + 1) * step);
    centre = std::clamp(centre, 1., std::max(1., high));
    sigma = std::clamp(sigma, minimum_sigma, (edge - centre + corrections) / skirt);
    double loss = 0;
    if (centre + skirt * sigma > edge) {
      first = last + 1;
      for (unsigned i = 0; i < trim.size(); ++i) {
        const double k = first + i;
        const double gain = weight(k);
        trim[i] = gain * reject(k * step);
        loss += trim[i] * (2 * gain - trim[i]);
      }
    }
    return loss;
  }

  // for a wide packet the sine can only reach a fraction of full height.
  // ramp the bounded peak so changing width and centre together stays safe.
  double height() const noexcept {
    return std::min(1., .6065306597126334 * centre / sigma);
  }

  double burst(double phase) const noexcept {
    const double t = phase < .5 ? phase : 1 - phase;
    const double scale = signal::tau * sigma;
    const auto pulse = [&](double x) { return bell(scale * x) * signal::sine(x * centre); };
    double value = 0;
    if (t * scale < skirt) {
      value = pulse(t);
      // overlapping neighbours keep a fractional carrier smooth at a wrap.
      for (double i = 1; (i - t) * scale < skirt; ++i) {
        value -= pulse(i - t);
        if ((i + t) * scale < skirt) {
          value += pulse(i + t);
        }
      }
    }
    if (first) {
      for (unsigned i = 0; i < trim.size(); ++i) {
        value -= trim[i] * signal::sine((first + i) * t);
      }
    }
    return phase < .5 ? value : -value;
  }

public:
  double centre, sigma, level, core;
  bool operator==(const formant_packet&) const = default;

  formant_packet(formant_state position, double step) noexcept
      : centre(position.centre), sigma(position.sigma), level(position.peak),
        core(position.core) {
    if (centre < 1 || sigma < minimum_sigma || !fits(step)) {
      limit(step);
    }
    level /= height();
  }

  formant_packet(const control_values& m, double hz, double step) noexcept {
    centre = m.centre() * formant_scale(m.tracking(), hz);
    const double width = m.bandwidth() * formant_scale(m.width_track(), hz);

    // ease into the spacing limit. a narrower window would switch the
    // dominant harmonic abruptly at each half-integer.
    sigma = (width < 1 ? (2 + width * width * width) / 3 : width) / fwhm;
    const double loss = limit(step);

    // include the overlap with the fundamental. give wide, short
    // transients a little more headroom than a continuous tone.
    constexpr double nominal = .78, headroom_limit = 3.5;
    const double a = m.core() * .01;
    const double b = 1 - a;
    const double packet = b / std::sqrt(std::max(1.e-18, power() - loss));
    const double overlap = packet * weight(1) * (1 - reject(step));

    const double gain = nominal / std::sqrt(a * a + b * b + 2 * a * overlap);
    const double crest = std::sqrt(2 * sigma / std::numbers::inv_sqrtpi);
    const double peak = nominal * (a + b * crest) / (headroom_limit * std::sqrt(a * a + b * b));
    const double headroom = gain / std::sqrt(std::sqrt(1 + peak * peak * peak * peak));
    level = packet * headroom;
    core = a * headroom;
  }

  double peak() const noexcept {
    return level * height();
  }

  double bandwidth() const noexcept {
    return sigma * fwhm;
  }

  // one-based, including the fundamental blend and the upper taper.
  double harmonic(unsigned index) const noexcept {
    const double k = index;
    double amplitude = weight(k);
    if (first && k >= first) {
      const auto pos = unsigned(k - first);
      amplitude = pos < trim.size() ? amplitude - trim[pos] : 0;
    }
    return level * amplitude + (index == 1 ? core : 0.);
  }

  double top() const noexcept {
    if (!level) {
      return 1;
    }
    const double end = centre + 4 * sigma;
    return first ? std::min(end, first + corrections - 1) : end;
  }

  double read(double phase) const noexcept {
    const double base = core * signal::sine.wrapped(phase);
    return level ? level * burst(phase) + base : base;
  }

  bool fits(double step) const noexcept {
    return (centre + skirt * sigma) * step <= shoulder;
  }
};

class formant_cache {
public:
  using cycle = sampled_cycle<63>;

private:
  std::optional<formant_packet> cached;
  cycle table;

public:
  const cycle* prepare(const formant_packet& packet) noexcept {
    if (!packet.level || packet.top() > cycle::limit) {
      return nullptr;
    }
    if (!cached || *cached != packet) {
      cached = packet;
      table.prepare_odd(packet.top(), [&](auto first, unsigned length) {
        for (unsigned i = 0; i < first.size(); ++i) {
          first[i] = float(packet.read(double(i) / length));
        }
      });
    }
    return &table;
  }
};

class formant_wave {
  formant_packet target;
  double top;
  ramp centre, sigma, peak, core;
  bool steady;
  projected_cycle::voice send{};
  const formant_cache::cycle* table{};
  double phase_step{}, other{};

  double read(
      const formant_packet& packet, unsigned i, double phase, double step, double weight
  ) const noexcept {
    if (!send.cycle) {
      return packet.read(phase);
    }
    const auto project = [&](const auto& wave) {
      return send.smooth(i, phase, step + phase_step, weight, packet.top(), wave);
    };
    const double direct =
        table ? project(*table) : project([&](double p) { return packet.read(p); });
    return direct ? direct * packet.read(phase) : 0.;
  }

  auto sample(double step, unsigned i, const auto& play) const noexcept {
    if (steady && (step <= top || target.fits(step))) {
      return play(target);
    }
    const auto at = [&](ramp control) {
      return send.cycle ? send.cycle->control(control, i) : control(i);
    };
    return play(formant_packet({at(centre), at(sigma), at(peak), at(core)}, step));
  }

public:
  formant_wave(
      formant_state& state,
      const control_values& m,
      const render_slice& slice,
      double step,
      double side
  ) noexcept
      : target(m, step * slice.rate, side), top(side) {
    if (!state.centre) {
      state = {target.centre, target.sigma, target.peak(), target.core};
    }
    centre = slice.ramp_to(state.centre, target.centre);
    sigma = slice.ramp_to(state.sigma, target.sigma);
    peak = slice.ramp_to(state.peak, target.peak());
    core = slice.ramp_to(state.core, target.core);
    steady = !centre.step && !sigma.step && !peak.step && !core.step;
  }

  void project(
      projected_cycle& cycle, formant_cache& cache, const member_shift& shift, double spread
  ) noexcept {
    send = {&cycle, shift.level, shift.pan, 1.};
    table = steady ? cache.prepare(target) : nullptr;
    phase_step = shift.phase.step;
    other = spread * .5;
  }

  double operator()(double phase, double step, unsigned i) const noexcept {
    return sample(step, i, [&](const auto& packet) {
      return read(packet, i, phase, step, 1.);
    });
  }

  std::array<double, 2> operator()(
      std::array<double, 2> phases, std::array<double, 2> steps, unsigned i
  ) const noexcept {
    return sample(std::max(steps[0], steps[1]), i, [&](const auto& packet) {
      return std::array{
          read(packet, i, phases[0], steps[0], 1. - other),
          read(packet, i, phases[1], steps[1], other)
      };
    });
  }
};

} // namespace knf::dsp
