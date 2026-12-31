#include "knf/dsp/effects/mesh.hpp"
#include "knf/dsp/signal.hpp"

#include <numbers>

namespace knf::dsp {
namespace {

using complex = std::complex<double>;
constexpr double attenuation_60db = 3 * std::numbers::ln10;

// solve (I - scattering * returns) x = 1 at one frequency. every
// round trip loses energy, so the leading blocks are invertible.
mesh_lines<complex> solve(mesh_lines<mesh_lines<complex>> matrix) noexcept {
  mesh_lines<complex> x{1., 1., 1., 1.};
  for (unsigned i = 0; i < x.size(); ++i) {
    const auto inverse = 1. / matrix[i][i];
    x[i] *= inverse;
    for (unsigned j = i + 1; j < x.size(); ++j) {
      matrix[i][j] *= inverse;
    }
    for (unsigned k = i + 1; k < x.size(); ++k) {
      const auto factor = matrix[k][i];
      x[k] -= factor * x[i];
      for (unsigned j = i + 1; j < x.size(); ++j) {
        matrix[k][j] -= factor * matrix[i][j];
      }
    }
  }

  for (unsigned i = x.size(); i-- > 0;) {
    for (unsigned j = i + 1; j < x.size(); ++j) {
      x[i] -= matrix[i][j] * x[j];
    }
  }
  return x;
}

} // namespace

mesh_tuning::mesh_tuning(const control_values& m, double key, double rate) noexcept
    : pickup{m.pickup_a() * .01, m.pickup_b() * .01, m.pickup_c() * .01, m.pickup_d() * .01},
      drive(m.loop_drive()), coupling(m.coupling() * .01), mix(m.mix() * .01) {
  const double root = .5 * rate / mesh_delay::period(m, key, rate);
  const mesh_lines<double> ratios{1, m.ratio_b(), m.ratio_c(), m.ratio_d()};
  for (unsigned i = 0; i < lines.size(); ++i) {
    auto& path = lines[i];
    path.period = mesh_delay::period(root * ratios[i], rate);

    // loss is proportional to time in flight. at full damping, 1 kHz
    // decays twice as fast as the bottom of the spectrum.
    const double hz = .5 * rate / path.period;
    const double loss = attenuation_60db * 1000 * path.period / (m.decay() * rate);
    const double colour = .00001 * m.damp() * hz;
    path.feedback = -std::exp(-loss);
    path.damp(std::exp(-loss * colour * colour));
  }
}

mesh_filter::mesh_filter(const mesh_tuning& t) noexcept : current(t) {
  for (unsigned i = 0; i < paths.size(); ++i) {
    paths[i].set(t.lines[i]);
  }
  rotate();
}

void mesh_filter::rotate() noexcept {
  // each row is orthogonal to the others. direct² + 3 cross² = 1
  // all the way from isolated strings to an equal four-way split.
  const double x = current.coupling;
  const double inverse = 1 / (3 + x * x);
  direct = (3 - x * x) * inverse;
  cross = 2 * x * inverse;
}

void mesh_filter::follow(const mesh_tuning& target, double amount) noexcept {
  for (unsigned i = 0; i < paths.size(); ++i) {
    paths[i].follow(current.lines[i], target.lines[i], amount);
    signal::smooth(current.pickup[i], target.pickup[i], amount);
  }
  if (current.coupling != target.coupling) {
    signal::smooth(current.coupling, target.coupling, amount);
    rotate();
  }
  current.drive.follow(target.drive, amount);
  signal::smooth(current.mix, target.mix, amount);
}

comb_sample mesh_filter::process(
    memory& side, mesh_delay& delay, unsigned channel, double input, unsigned outlet
) const noexcept {
  mesh_lines<double> returns;
  double wet = 0, isolated = 0;
  for (unsigned i = 0; i < paths.size(); ++i) {
    const auto tape = delay.channel(channel, i);
    const auto& line = current.lines[i];
    const double wave = paths[i].loop.read(tape);
    const double driven = side[i].saturate(current.drive, tape, line.loop, wave);
    wet += wave * current.pickup[i];
    if (outlet == i + 2) {
      isolated = wave;
    }
    returns[i] = paths[i].feedback(line, side[i], driven);
  }

  // move the pickups without changing excitation or coupling. a muted
  // line still moves the other three and can be heard on its own.
  const auto waves = scatter(returns);
  for (unsigned i = 0; i < paths.size(); ++i) {
    delay.channel(channel, i).write(.5 * input + waves[i]);
  }
  return {.5 * wet, .5 * (outlet > 1 ? isolated : wet)};
}

complex mesh_filter::response(double cycles) const noexcept {
  const double angle = -signal::tau * cycles;
  const auto z = std::polar(1., angle);
  mesh_lines<mesh_lines<complex>> matrix;
  mesh_lines<complex> taps;
  for (unsigned i = 0; i < paths.size(); ++i) {
    const auto [wave, back] = paths[i].response(current.lines[i], angle, z);
    taps[i] = wave;
    mesh_lines<complex> column{};
    column[i] = back;
    const auto reflected = scatter(column);
    for (unsigned j = 0; j < paths.size(); ++j) {
      matrix[j][i] = double(i == j) - reflected[j];
    }
  }

  const auto input = solve(matrix);
  complex wet{};
  for (unsigned i = 0; i < paths.size(); ++i) {
    wet += taps[i] * input[i] * current.pickup[i];
  }
  return 1. + current.mix * (.25 * wet - 1.);
}

void mesh_state::run(
    const control_values& m, double key, double rate, const effect_block& block
) noexcept {
  const auto& t = render(mesh_tuning(m, key, rate), rate, block);
  tail_ms = m.decay() + t.lines[0].period * 1000 / rate;
}

} // namespace knf::dsp
