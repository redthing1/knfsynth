#include "check.hpp"
#include "knf/dsp/sources/formant.hpp"
#include "knf/dsp/sources/pulse.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/dsp/sources/table.hpp"
#include "knf/math/fft.hpp"

#include <array>
#include <cmath>
#include <initializer_list>
#include <span>

namespace {
using namespace knf;
using namespace knf::dsp;

constexpr unsigned size = 2048;
constexpr double rate = 48000, start_phase = .17;
using spectrum = std::array<fft::bin, size>;

struct phase_drive {
  double depth{2}, ratio{3};

  double operator()(double phase) const {
    return depth / signal::tau * std::sin(ratio * signal::tau * phase);
  }
};

// sweep a single period slowly enough to separate the intended sidebands
// from the ones that would fold at playing speed.
spectrum reference(const auto& wave, unsigned divisions = 1, phase_drive modulation = {}) {
  spectrum bins{};
  for (unsigned i = 0; i < size; ++i) {
    // a hard step can fall between samples of the reference itself.
    double sum = 0;
    for (unsigned j = 0; j < divisions; ++j) {
      const double t = (i + ((j + .5) / divisions - .5)) / size;
      sum += wave(signal::fraction(start_phase + t + modulation(t)));
    }
    bins[i].real = float(sum / (size * divisions));
  }
  fft::forward(bins);
  return bins;
}

void compare(spectrum& played, std::span<const fft::bin> target, unsigned turns) {
  fft::forward(played);
  double power = 0, error = 0;
  for (unsigned i = 0; i <= size * 3 / 8; ++i) {
    const auto expected = i % turns ? fft::bin{} : target[i / turns];
    const double x = played[i].real - expected.real;
    const double y = played[i].imag - expected.imag;
    power += expected.real * expected.real + expected.imag * expected.imag;
    error += x * x + y * y;
  }
  CHECK(power > .001);
  CHECK(error < 1.e-4 * power);
}

void moving_depth() {
  constexpr unsigned turns = 173;
  auto m = defaults(module_kind::osc);
  m[param::width] = m[param::shape] = 0;
  m[param::phase] = start_phase * 100;

  // a table a twelfth below the carrier can play the same trajectory
  // on its third harmonic. divide both the phase and its modulation.
  wavetable::point point;
  for (unsigned i = 0; i < point.samples.size(); ++i) {
    const double t = signal::tau * i / point.samples.size();
    point.samples[i] = float(.5 * (std::sin(t) + std::sin(3 * t)));
  }
  const auto drawing = make_drawing(wavetable({&point, 1}, nullptr, {3, 3}));
  auto table = defaults(module_kind::table);
  table[param::width] = 0;
  table[param::ratio] = 1. / 3;
  table[param::phase] = m.phase() / 3;

  // keep the carrier and all the sidebands in phase with an eightfold
  // reference, including the slow beat from a second driver.
  for (bool pair : {false, true}) {
    const auto drive = [pair](double t) {
      const double phase = 2 * turns * signal::tau * t;
      if (pair) {
        return .65 * std::sin(phase) + .24 * std::sin(phase + 3 * signal::tau * t);
      }
      return (.58 + .31 * std::sin(2 * signal::tau * t)) * std::sin(phase);
    };
    std::array<fft::bin, 8 * size> target{};
    for (unsigned i = 0; i < target.size(); ++i) {
      const double t = double(i) / target.size();
      const double phase = start_phase + turns * t + drive(t);
      target[i].real = float(std::sin(signal::tau * phase) / target.size());
    }
    fft::forward(target);

    oscillator_bank bank, scanned;
    source_output out{};
    source_input input;
    spectrum played{}, detail{};
    const render_slice slice{rate, rate * turns / size, 0, quantum};
    for (unsigned start = 0; start < 2 * size; start += quantum) {
      input.clear(quantum);
      for (unsigned i = 0; i < quantum; ++i) {
        input.phase[i] = float(drive(double(start + i) / size));
      }
      bank.render({m, {}}, slice, &input, out);
      for (unsigned i = 0; i < quantum; ++i) {
        played[start % size + i].real = out.audio[i] / size;
        input.phase[i] /= 3;
      }
      scanned.render(
          {table, drawing}, slice, &input, out, {.table = {.read = table_output::split}}
      );
      for (unsigned i = 0; i < quantum; ++i) {
        detail[start % size + i].real = 2 * out.detail[i] / size;
      }
    }
    compare(played, target, 1);
    compare(detail, target, 1);
  }
}

void harmonic_driver() {
  constexpr unsigned turns = 47;
  auto m = defaults(module_kind::osc);
  m[param::width] = m[param::shape] = 0;
  m[param::phase] = start_phase * 100;
  auto wire = defaults(module_kind::wire);
  wire[param::link] = unsigned(oscillator_input::mode::phase);
  wire[param::depth] = 20;

  // A 5:1 driver sweeps by six percent.
  // Its third harmonic stays in band but its PM sidebands do not.
  const auto clock = [](double t) {
    return 5 * turns * (t + .06 * std::sin(signal::tau * t) / signal::tau);
  };
  const auto drive = [&](double t) {
    const double a = signal::tau * clock(t);
    return .8 * (std::sin(a) + .32 * std::sin(3 * a + .3));
  };
  std::array<fft::bin, 8 * size> target{};
  for (unsigned i = 0; i < target.size(); ++i) {
    const double t = double(i) / target.size();
    const double phase =
        start_phase + turns * t + .2 * oscillator_input::phase_range * drive(t);
    target[i].real = float(std::sin(signal::tau * phase) / target.size());
  }
  fft::forward(target);

  oscillator_bank bank;
  source_input input;
  source_output driver{}, out{};
  sync_clock timing{};
  driver.clock = &timing;
  wire_motion amount{};
  spectrum played{};
  const render_slice slice{rate, rate * turns / size, 0, quantum};
  for (unsigned start = 0; start < 2 * size; start += quantum) {
    input.clear(quantum);
    for (unsigned i = 0; i < quantum; ++i) {
      const double t = double(start + i) / size;
      timing.step[i] = float(clock(t + 1. / size) - clock(t));
      driver.audio[i] = float(drive(t));
    }
    input.add(driver, m, wire, slice, amount);
    bank.render({m, {}}, slice, &input, out);
    for (unsigned i = 0; i < quantum; ++i) {
      played[start % size + i].real = out.audio[i] / size;
    }
  }
  compare(played, target, 1);
}

void stalled_edge(unsigned turns, double bend, bool fm) {
  auto m = defaults(module_kind::osc);
  m[param::shape] = 2;
  m[param::width] = 0;
  m[param::phase] = 50;

  // at index one the saw stops on its reset. a little more depth
  // adds two crossings. bend both clocks together through the turn.
  oscillator_bank bank;
  source_input input;
  source_output out{};
  spectrum played{};
  std::array<fft::bin, 8 * size> target{};
  double phase = 0;
  for (unsigned start = 0; start < 2 * size; start += quantum) {
    const double step = turns * (1 + bend * std::sin(signal::tau * start / size)) / size;
    const auto drive = [&](double i) {
      const double index = 1 + .3 * std::sin(signal::tau * (start + i) / size);
      return index / signal::tau * std::sin(signal::tau * (phase + i * step));
    };
    input.clear(quantum);
    for (unsigned i = 0; i < quantum; ++i) {
      if (fm) {
        input.frequency[i] = float(drive(i + 1) - drive(i));
      } else {
        input.phase[i] = float(drive(i));
      }
    }
    bank.render({m, {}}, {rate, rate * step, 0, quantum}, &input, out);
    if (start >= size) {
      for (unsigned i = 0; i < quantum; ++i) {
        played[start - size + i].real = out.audio[i] / size;
      }
      for (unsigned i = 0; i < 8 * quantum; ++i) {
        double sum = 0;
        for (unsigned j = 0; j < 16; ++j) {
          const double t = (i + (j + .5) / 16 - .5) / 8;
          sum += 2 * signal::fraction(.5 + phase + step * t + drive(t)) - 1;
        }
        target[(start - size) * 8 + i].real = float(sum / (16 * target.size()));
      }
    }
    phase += quantum * step;
  }
  fft::forward(target);
  compare(played, target, 1);
}

void check_cycle(
    module_view model,
    unsigned turns,
    const spectrum& target,
    const spectrum* upper = nullptr,
    phase_drive modulation = {}
) {
  const double step = double(turns) / size;
  auto m = model.values;
  m[param::width] = 0;
  m[param::phase] = start_phase * 100;

  // the same trajectory reached through phase offsets or changes in speed.
  for (bool fm : {false, true}) {
    oscillator_bank bank;
    source_output out{};
    source_input input;
    harmonic_state harmonics;
    pulse_spectrum pulses;
    const oscillator_frame frame{
        .harmonics = m.kind() == module_kind::wave ? &harmonics : nullptr,
        .pulses = m.kind() == module_kind::pulse ? &pulses : nullptr,
        .table = {.read = upper ? table_output::split : table_output::all}
    };
    spectrum played{}, detail{};
    for (unsigned start = 0; start < 2 * size; start += quantum) {
      input.clear(quantum);
      for (unsigned i = 0; i < quantum; ++i) {
        const double t = step * (start + i);
        if (fm) {
          input.frequency[i] = float(modulation(t + step) - modulation(t));
        } else {
          input.phase[i] = float(modulation(t));
        }
      }

      bank.render({m, model.drawing}, {rate, rate * step, 0, quantum}, &input, out, frame);
      if (start >= size) {
        for (unsigned i = 0; i < quantum; ++i) {
          played[start + i - size].real = out.audio[i] / size;
          if (upper) {
            detail[start + i - size].real = out.detail[i] / size;
          }
        }
      }
    }
    compare(played, target, turns);
    if (upper) {
      compare(detail, *upper, turns);
    }
  }
}

void warped_table() {
  constexpr unsigned turns = 45;
  constexpr double step = double(turns) / size;
  wavetable::point cycle;
  for (unsigned i = 0; i < cycle.samples.size(); ++i) {
    const double t = signal::tau * i / cycle.samples.size();
    cycle.samples[i] = float(
        .36 * std::sin(t) + .17 * std::cos(3 * t) + .36 * std::sin(7 * t) +
        .10 * std::cos(9 * t)
    );
  }
  const std::array rows{wavetable::row{0, {&cycle, 1}}};
  const auto drawing = make_drawing(wavetable(rows, table_mode::linear, nullptr, {6, 8}));
  auto m = defaults(module_kind::table);
  m[param::warp] = 38;
  m[param::warp_focus] = 24;
  m[param::warp_bends] = 1.5;
  m[param::width] = 0;

  table_position position;
  table_bands bands({m, drawing}, step);
  table_scan scan(
      m, {rate, rate * step, 0, quantum}, bands, {.read = table_output::split}, position
  );
  const auto full = reference([&](double phase) { return scan.render(0, phase).full; });
  const auto upper = reference([&](double phase) { return scan.render(0, phase).selected; });
  check_cycle({m, drawing}, turns, full, &upper);
}

void reversing_table(
    unsigned partial, std::initializer_list<unsigned> speeds, phase_drive drive = {}
) {
  const auto bright = [partial](double phase) {
    return .63 * std::cos(partial * signal::tau * phase);
  };
  const auto wave = [&](double phase) {
    return bright(phase) + .28 * std::sin(7 * signal::tau * phase);
  };
  wavetable::point cycle;
  for (unsigned i = 0; i < cycle.samples.size(); ++i) {
    cycle.samples[i] = float(wave(double(i) / cycle.samples.size()));
  }
  const std::array rows{wavetable::row{0, {&cycle, 1}}};
  const table_group top{partial - 4, partial + 12};
  const auto drawing = make_drawing(wavetable(rows, table_mode::linear, nullptr, top));
  const auto m = defaults(module_kind::table);
  const auto full = reference(wave, 1, drive);
  const auto upper = reference(bright, 1, drive);
  for (unsigned turns : speeds) {
    check_cycle({m, drawing}, turns, full, &upper, drive);
  }
}

void pulse_phase_projection() {
  auto m = defaults(module_kind::osc);
  m[param::shape] = 2;
  m[param::pulse_mix] = -80;
  m[param::duty] = 31;
  m[param::pulse_phase] = 108;

  const auto target = reference(
      [](double t) {
        const double p = signal::fraction(t + .3);
        return 2 * t - 1 - .8 * (.31 - double(p < .31));
      },
      128
  );
  check_cycle({m, {}}, 173, target);
}

void swept_pulse() {
  auto m = defaults(module_kind::pulse);
  m[param::density] = 3;
  m[param::detail] = 40;
  m[param::bend] = 40;
  m[param::core] = m[param::bite] = 50;
  m[param::drift] = 0;
  for (unsigned turns : {45u, 179u}) {
    const double step = double(turns) / size;
    pulse_state state;
    pulse_spectrum memory;
    const pulse_wave wave(m, {rate, rate * step, 0, quantum}, state, memory, {});
    const auto target = reference([&](double phase) {
      std::array<double, pulse_wave::width> phases{};
      phases[0] = phase;
      return wave.read(phases, 0, step)[0];
    });
    check_cycle({m, {}}, turns, target);
  }
}

void feedback_operator() {
  auto m = defaults(module_kind::fmo);
  m[param::feedback] = 91.5;
  m[param::harmonic] = 2.4;
  m[param::core] = 67;
  for (unsigned turns : {45u, 179u}) {
    const double step = double(turns) / size;
    operator_state state{};
    const operator_wave wave(state, m, {rate, rate * step, 0, quantum}, true, {}, nullptr);
    const projected_wave read{wave, projected_cycle::voice{}, 0};
    const auto target = reference([&](double phase) { return read(phase, step, 0); });
    check_cycle({m, {}}, turns, target);
  }
}

void wrapped_triangle() {
  auto m = defaults(module_kind::wrap);
  m[param::turns] = 4.5;
  m[param::symmetry] = 36;
  m[param::core] = 25;
  for (double fold : {0., .6, 1.}) {
    m[param::fold] = fold * 2;
    const auto target = reference(
        [&](double phase) {
          const double t = 2 * std::min(phase / .36, (1 - phase) / .64) - 1;
          const double x = t * 4.5;
          const double turns = std::floor((x + 1) * .5);
          const double wrap = x - 2 * turns;
          const double mirror = (int(turns) & 1) ? -wrap : wrap;
          return .25 * t + .75 * (wrap + fold * (mirror - wrap));
        },
        32
    );
    check_cycle({m, {}}, 45, target);
  }
}

void split_harmonics() {
  harmonic_frames data{};
  for (auto& frame : data.tones) {
    frame[0] = .72;
    frame[2] = .23;
    frame[6] = .17;
    frame[10] = .115;
    frame[16] = .11;
  }
  auto m = defaults(module_kind::wave);
  m[param::tilt] = m[param::odd] = 0;
  m[param::split] = 6;
  m[param::low] = 76;
  m[param::top] = 91;
  const auto drawing = make_drawing(data);
  const auto part = [&](double phase, bool high) {
    double sum = 0;
    for (unsigned j = 0; j < data.tones[0].size(); ++j) {
      if ((j + 1 >= m.split()) == high) {
        sum += data.tones[0][j] * std::sin((j + 1) * signal::tau * phase);
      }
    }
    return .92 * (high ? .91 : .76) * sum;
  };

  const auto both =
      reference([&](double phase) { return part(phase, false) + part(phase, true); });
  const auto upper = reference([&](double phase) { return part(phase, true); });
  check_cycle({m, drawing}, 45, both, &upper);
}
} // namespace

void check_projected_cycle() {
  moving_depth();
  harmonic_driver();
  for (bool fm : {false, true}) {
    stalled_edge(11, 0, fm);
    stalled_edge(11, .03, fm);
    stalled_edge(43, 0, fm);
  }
  warped_table();

  // sweep through nyquist at each order, then sit inside each transition.
  reversing_table(76, {2, 3, 4, 6});
  reversing_table(58, {4});
  reversing_table(75, {4});

  // float phase offsets lose precision at a slow reversal. the sample
  // density must stay steady as the drive passes through zero speed.
  reversing_table(68, {3}, {.depth = 10, .ratio = 1});

  pulse_phase_projection();
  swept_pulse();
  wrapped_triangle();
  feedback_operator();
  split_harmonics();
  const auto m = defaults(module_kind::formant);
  for (unsigned turns : {45u, 75u, 179u}) {
    const double step = double(turns) / size;
    const formant_packet band(m, rate * step, step);
    check_cycle({m, {}}, turns, reference([&](double t) { return band.read(t); }));
  }
}
