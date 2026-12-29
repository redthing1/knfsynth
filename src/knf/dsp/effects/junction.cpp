#include "knf/dsp/effects/junction.hpp"

namespace knf::dsp {
namespace {

constexpr double warp = signal::pi / junction_state::sampler::factor;

double feedback_for(const control_values& m) noexcept {
  return 2 * m.q() / catalog::resonance_onset;
}

struct injection {
  double low, band, high, coupled;

  explicit injection(double position) noexcept {
    low = std::max(0., 1 - .02 * position);
    high = std::max(0., .02 * position - 1);
    band = 1 - low - high;
    // high enters at the second capacitor and also loads the first.
    coupled = band + 2 * high;
  }
};

// both arms draw on the same bias. even under overload retain 40% conductance.
double conductance(double demand) noexcept {
  return (2 + .4 * demand) / (2 + demand);
}

struct readings {
  cutoff_range corner;
  double gain = 1, load = 1;

  void report(filter_peaks& peaks) const noexcept {
    if (corner.high > 0) {
      peaks.range.include(
          {std::atan(corner.low) / warp,
           std::atan(corner.high) / warp,
           std::max(.001, corner.damping)}
      );
    }
    peaks.input = std::max(peaks.input, 1 / (gain * gain) - 1);
    peaks.cells = std::max(peaks.cells, 1 / (load * load) - 1);
  }
};

struct network {
  injection feed;
  double feedback, power, ring_energy;
  double tracking, normalize, slope_load;

  network(double position, double gain, double drive) noexcept
      : feed(position), feedback(gain), power(drive * drive) {
    // in a free ring the extra gain settles at two. compensate the
    // conductance drop at that energy so the ring tracks cutoff.
    ring_energy = std::max(0., gain * gain / 4 - 1);
    tracking = 1 / conductance(ring_energy);
    normalize = 1 / (1 + gain);

    const double across = feed.low - feed.high;
    slope_load = across * across + feed.coupled * feed.coupled;
  }

  void rescale(resonant_filter<2>& circuit, double previous) const noexcept {
    // change the radius of an established ring without bending its pitch.
    // the overlap is one on the orbit and small on a weak tail or a hot input.
    const double energy = previous * circuit.energy();
    const double sum = energy + ring_energy;
    const double overlap = 4 * ring_energy * energy / (sum * sum);
    const double scale = std::sqrt(1 + overlap * (previous / power - 1));
    for (double& x : circuit.state) {
      x *= scale;
    }
  }

  double step(
      const junction_state::sampler::point& p,
      double g,
      double& charge,
      double& stored,
      readings& peak
  ) const noexcept {
    const double low = feed.low * p.value;
    const double band = feed.band * p.value;
    const double high = feed.high * p.value;

    // store the first capacitor voltage plus twice the second. the
    // interstage current then cancels out of the first equation.
    const double voltage = stored + high;
    const double current = charge + feed.coupled * p.value;
    const double across = low - voltage;

    // include the local input ramp and the charge it can move in a half
    // step. a bright crossing shouldn't briefly release both arms.
    const double slope = 3 * p.slope * p.slope;
    const double demand = across * across + current * current + slope * slope_load;
    const double scale = conductance(power * demand);
    const double t = std::min(std::tan(warp * frequency_limit), g * tracking * scale);

    const double change = g * g * (low * low + band * band) + slope * feed.high * feed.high;
    const double energy = voltage * voltage + charge * charge + change;
    const double extra = feedback / std::sqrt(1 + power * energy);
    const double gain = (1 + extra) * normalize;
    const double damping = 2 - extra;

    peak.gain = std::min(peak.gain, gain);
    peak.load = std::min(peak.load, scale);
    peak.corner.include({t, t, damping});

    // close the positive return inside the midpoint solve. without input,
    // stored energy changes by -4*t*damping*mid², even under cutoff fm.
    const double mid = (voltage + t * (current + t * low)) / (1 + t * (damping + t));
    charge += 2 * t * (low - mid);
    stored += 2 * (mid - voltage);
    return 8 * signal::protect(.125 * gain * mid);
  }
};

} // namespace

void junction_state::run(
    const control_values& m,
    cutoff_motion pitch,
    filter_audio audio,
    filter_peaks& peaks,
    double rate,
    bool gated
) noexcept {
  feedback.set(feedback_for(m), rate);
  morph.set(m.morph(), rate);
  drive.set(.4 * signal::gain(m.push()), rate);

  double g = std::tan(warp * pitch.base);
  readings peak;
  const auto process = [&]<std::size_t n>(const std::array<double, n>& input, filter_mix mix) {
    const network model(morph.next(), feedback.next(), drive.next());
    if (model.ring_energy > 0 && previous_power && previous_power != model.power) {
      for (unsigned ch = 0; ch < n; ++ch) {
        model.rescale(sides[ch].circuit, previous_power);
      }
    }
    previous_power = model.power;

    const auto step = [&](const auto& points, std::optional<double> at) {
      if (at) {
        g = std::tan(warp * *at);
      }
      std::array<double, n> out{};
      for (unsigned ch = 0; ch < n; ++ch) {
        auto& circuit = sides[ch].circuit;
        if (!circuit.sleeping()) {
          auto& [charge, stored] = circuit.state;
          out[ch] = model.step(points[ch], g, charge, stored, peak);
        }
      }
      return out;
    };
    return oversample(*this, input, pitch, mix, step);
  };
  const filter_mix balance{signal::gain(m.trim()), m.mix() * .01, signal::switch_step(rate)};
  resonate(*this, audio, pitch, balance, gated ? 0 : rate, process);
  peak.report(peaks);
}

std::complex<double> junction_response(
    const control_values& m, double frequency, double cutoff, double played
) noexcept {
  const injection feed(m.morph());
  const double feedback = feedback_for(m);
  const double damping = played ? played : std::max(.001, 2 - feedback);
  const double gain = played ? std::min(1., (3 - played) / (1 + feedback)) : 1.;
  const double g = std::tan(warp * cutoff);

  const auto stage = [&](double f) {
    const double x = std::tan(signal::pi * f) / g;
    const std::complex<double> input{feed.low - feed.high * x * x, x * feed.coupled};
    return input / std::complex<double>{1 - x * x, x * damping};
  };
  return signal::gain(m.trim()) * gain * junction_state::sampler::response(frequency, stage);
}

} // namespace knf::dsp
