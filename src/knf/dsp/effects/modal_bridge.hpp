#pragma once

#include "knf/dsp/signal.hpp"
#include "knf/patch/material.hpp"

#include <algorithm>
#include <cmath>

namespace knf::dsp {

struct modal_motion {
  mode_values x{}, y{};
};

struct modal_joint {
  mode_values weight{};
  double power{}, compliance{};

  void add(unsigned index, double value, double hz) noexcept {
    weight[index] = value;
    power += value * value;
    compliance += value * value / hz;
  }
};

// a single contact point on each body. only the projections onto those
// points interact. every orthogonal motion keeps its energy and phase.
class modal_bridge {
  double return_a{}, return_b{}, transfer{};

public:
  void connect(const modal_joint& a, const modal_joint& b, double split, double rate) noexcept {
    const double length = std::sqrt(a.power * b.power);
    if (!split || length < 1.e-24) {
      *this = {};
      return;
    }

    // keep the lower normal frequency positive even for deep bass notes.
    const double limit = 1.6 / std::sqrt(a.compliance * b.compliance);
    const double angle = signal::pi * std::min(split, limit) * length / rate;
    const double half = std::sin(.5 * angle);
    const double change = -2 * half * half;
    return_a = change / a.power;
    return_b = change / b.power;
    transfer = std::sin(angle) / length;
  }

  void exchange(
      const modal_joint& u, modal_motion& a, const modal_joint& v, modal_motion& b
  ) const noexcept {
    if (!transfer) {
      return;
    }

    double ax = 0, ay = 0, bx = 0, by = 0;
    for (unsigned i = 0; i < limits::modes; ++i) {
      ax += u.weight[i] * a.x[i];
      ay += u.weight[i] * a.y[i];
      bx += v.weight[i] * b.x[i];
      by += v.weight[i] * b.y[i];
    }

    // rotate the two complex projections by [cos, i sin; i sin, cos].
    // use both incoming states before writing either return.
    const double dax = return_a * ax - transfer * by;
    const double day = return_a * ay + transfer * bx;
    const double dbx = return_b * bx - transfer * ay;
    const double dby = return_b * by + transfer * ax;
    for (unsigned i = 0; i < limits::modes; ++i) {
      a.x[i] += u.weight[i] * dax;
      a.y[i] += u.weight[i] * day;
      b.x[i] += v.weight[i] * dbx;
      b.y[i] += v.weight[i] * dby;
    }
  }
};

} // namespace knf::dsp
