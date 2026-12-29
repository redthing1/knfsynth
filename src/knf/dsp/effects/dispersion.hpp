#pragma once

#include "knf/dsp/signal.hpp"

#include <array>
#include <complex>

namespace knf::dsp {

// identical first-order allpasses in a lossless scattering form.
class dispersion_filter {
  using complex = std::complex<double>;
  double a{}, b{};

  double stored_energy(double radius, double h) const noexcept {
    const double gap = radius - a;
    return b * b / (gap * gap + 4 * radius * a * h * h);
  }

public:
  static constexpr unsigned sections = 4;
  using memory = std::array<double, sections>;
  double follow{1 / (1 + .5 * sections)};

  // cycles at the fundamental, excluding one sample per section.
  static double extra_phase(double period, double stiffness) noexcept {
    // match the first few modes of a stiff string, f[n] ~ n sqrt(1 + B n^2).
    // solve d^3 - d = x^3 for each section's dc delay so the bend stays
    // consistent across pitches and sample rates.
    constexpr double max_b = .02;
    const double scale = std::cbrt(1.5 * max_b / (sections * signal::pi * signal::pi));
    const double x = scale * period * stiffness;
    double d = std::sqrt(1 + x * x);
    for (unsigned i = 0; i < 3; ++i) {
      d -= (d * (d * d - 1) - x * x * x) / (3 * d * d - 1);
    }

    const double angle = signal::pi / period;
    return sections * (std::atan(d * std::tan(angle)) - angle) / signal::pi;
  }

  dispersion_filter() = default;

  // match the phase of (z^-1 - a) / (1 - a z^-1) at the decaying
  // fundamental. h and k are the half-angle sine and cosine.
  dispersion_filter(double extra, double radius, double h, double k) noexcept {
    const auto [s, c] = signal::sine.quadrature(extra / sections);
    const double sum = s + 2 * h * (k * c - h * s);
    const double loss = .5 * (1 / radius - radius) * sum;
    const double sine = 2 * h * k;
    a = s / (radius * sum + loss + std::sqrt(sine * sine + loss * loss));
    b = std::sqrt((1 - a) * (1 + a));
    const double group_delay = sections * stored_energy(1, h);
    follow = 1 / (1 + .5 * group_delay);
  }

  bool active() const noexcept {
    return b > 0;
  }

  double gain(double radius, double h) const noexcept {
    return std::pow(1 + (1 - radius * radius) * stored_energy(radius, h), .5 * sections);
  }

  // unwrap phase one section at a time so the preview follows the
  // right mode even when the total rotation exceeds half a turn.
  complex log_response(complex z) const noexcept {
    return double(sections) * std::log((z - a) / (1. - a * z));
  }

  complex delay(complex z) const noexcept {
    return double(sections) * z * b * b / ((z - a) * (1. - a * z));
  }

  double run(double input, memory& state) const noexcept {
    // each scattering step preserves energy even as stiffness changes.
    for (auto& stored : state) {
      const double next = b * input + a * stored;
      input = b * stored - a * input;
      stored = next;
    }
    return input;
  }
};

} // namespace knf::dsp
