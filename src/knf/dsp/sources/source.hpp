#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/channels.hpp"
#include "knf/dsp/random.hpp"
#include "knf/dsp/sources/board.hpp"
#include "knf/dsp/sources/bow.hpp"
#include "knf/dsp/sources/contact.hpp"
#include "knf/dsp/sources/dust.hpp"
#include "knf/dsp/sources/input.hpp"
#include "knf/dsp/sources/orbit.hpp"
#include "knf/dsp/sources/oscillator.hpp"
#include "knf/dsp/sources/receive.hpp"
#include "knf/dsp/sources/table_reader.hpp"
#include "knf/dsp/spectrum.hpp"
#include "knf/dsp/trigger.hpp"

#include <variant>
#include <vector>

namespace knf::dsp {

enum class source_tap { full, detail, preview };

// modulation uses the centre signal. a source can also supply a
// difference signal for the two channels entering a part's processors.
//
// detail is the secondary output. a temporary preview must not
// replace that output or change the signal sent to linked oscillators.
struct source_output {
  sample_block audio, detail, side, detail_side;
  sample_block preview, preview_side;

  // time of the centre oscillator's wrap in each sample interval.
  std::array<double, quantum> wrap;
  sync_clock* clock{};
  bool stereo = false;
  source_tap monitor{source_tap::full};
  ramp band_gain{1, 0};

  // only the monitored oscillator needs a second filter history.
  oscillator_audition* audition{};
  trigger_events* events{};
};

struct source_mix {
  sample_block dry, tap;

  void clear(unsigned frames) noexcept;
  void duplicate(const source_mix&, unsigned frames, bool tapped) noexcept;
  void listen(const source_output&, unsigned frames, int side) noexcept;
};

struct source_copy {
  source_port port;
  unsigned target;
};

struct source_destinations {
  source_mix& left;
  source_mix* right{};
  stereo* lane{};
  stereo* band{};
  std::span<const source_copy> copies{};
  std::span<stereo> buffers{};
};

struct noise_source {
  noise_random random;
  double ticks{};
  double pink1{}, pink2{}, pink3{};
  double phase{}, side{.13}, sub{}, held{}, last{};

  void render(const control_values&, const render_slice&, sample_block&) noexcept;
};

struct field_source {
  playback_cursor play;

  struct band_state {
    double a{}, b{}, gain{}, x{}, y{}, level{}, delta{};
  };

  noise_random random;
  std::array<band_state, noise_field::edges.size() - 1> bands{};
  double shift{}, focus{}, tilt{};
  double position{}, contact{};

  void retune(const control_values&, double frequency, double rate) noexcept;
  void follow(const noise_field&, double time, unsigned frames, bool fresh) noexcept;
  double render(
      const control_values&, const noise_field&, const render_slice&, sample_block&
  ) noexcept;
};

struct sample_source {
  struct grain {
    double phase{}, increment{}, position{}, gain{}, pan{}, cursor{};
    double rise{}, fall{}, ratio{1};
    float strength{};
    unsigned contact{};

    static double peak(double size_ms, double skew) noexcept {
      // Even a sharp edge keeps half a millisecond of fade.
      const double margin = .5 / size_ms;
      return std::clamp(skew * .01, margin, 1 - margin);
    }

    double window_phase() const noexcept {
      const double up = phase * rise;
      return up <= .5 ? up : 1 - (1 - phase) * fall;
    }
  };

  struct grain_player {
    static constexpr unsigned trigger_limit = 8;
    std::array<grain, limits::contacts> grains{};
    unsigned count{};
    double launch{};
    trigger edge;
    trigger::meter peaks;
    unsigned struck{};
    unsigned gate{};
    playback_cursor play;

    double render(
        const control_values&,
        const recording&,
        const render_slice&,
        noise_random&,
        source_output&,
        std::span<const trigger_event>,
        unsigned selection
    ) noexcept;
  };

private:
  // a note has only one reader. the grain bank and orbit spectrum share storage.
  std::variant<playback_cursor, grain_player, sample_orbit> reader;
  noise_random random;
  node_id file{};

  template <class Mode> Mode& select() noexcept {
    if (auto* active = std::get_if<Mode>(&reader)) {
      return *active;
    }
    return reader.emplace<Mode>();
  }

public:
  grain_player* active_grains() noexcept {
    return std::get_if<grain_player>(&reader);
  }

  void detach_contacts() noexcept {
    // a ringing grain survives a rewire. its row belonged to the old drawing.
    if (auto* state = active_grains()) {
      state->struck = 0;
      for (auto& g : std::span(state->grains).first(state->count)) {
        g.contact = 0;
      }
    }
  }

  void reset(phase_mode, unsigned seed) noexcept {
    *this = {};
    random.bits = seed;
  }

  double render(
      const control_values&,
      const recording&,
      const render_slice&,
      sample_orbit::scan&,
      source_output&,
      std::span<const trigger_event> events = {},
      unsigned selection = 0
  ) noexcept;
};

struct partial_source {
  playback_cursor play;

  struct component {
    double plain{}, selected{};
    double weight{-1}, stagger{}, side{};
  };

  std::array<component, partial_bank::capacity> components{};
  double age{}, selected_age{}, seek{};

  air_clock air;

  void reset(phase_mode, unsigned seed) noexcept {
    *this = {};
    air.tick = seed * 0x9e3779b1u;
  }

  double render(
      const control_values&,
      const partial_bank&,
      const render_slice&,
      source_output&,
      unsigned outlet
  ) noexcept;
};

class source_voices {
  struct harmonic_voice {
    oscillator_bank oscillator;
    harmonic_state harmonics;

    void reset(phase_mode mode, unsigned seed) noexcept {
      oscillator.reset(mode, seed);
    }
  };

  struct output_state {
    double level{}, cursor{-1}, heard_band{-1};
    double left{1}, right{1}, width{1};
    hit_counts strikes{};
    bool mixed{};
  };

  struct table_edit {
    struct transition {
      std::optional<stroke> playing{};
      stroke previous{};
      double amount{};
      oscillator_bank::preview preview{};
      double fading{};
      bool isolated{};
      table_heads heads{};
    };

    table_workspace* workspace{};
    std::array<drawing_data, 3> history;
    drawing_data isolated, former;
    std::vector<transition> notes;

    void replace(const module_spec&, stroke, drawing_data&) noexcept;
    void render(
        unsigned,
        stroke,
        unsigned outlet,
        bool split,
        oscillator_bank&,
        module_view,
        const render_slice&,
        const source_input*,
        source_output&
    ) noexcept;
  };

  std::unique_ptr<table_edit> edits;
  std::unique_ptr<pulse_spectrum> pulses;
  std::unique_ptr<sample_orbit::scan> orbit;

  channels<
      oscillator_bank,
      board_voice,
      receive_voice,
      harmonic_voice,
      noise_source,
      dust_source,
      field_source,
      bow_source,
      contact_source,
      sample_source,
      partial_source>
      engines;
  std::vector<output_state> outputs;

  const oscillator_bank& oscillator(unsigned slot, module_kind kind) const noexcept {
    if (kind == module_kind::wave) {
      return engines.get<harmonic_voice>(slot).oscillator;
    }
    return engines.get<oscillator_bank>(slot);
  }

public:
  static constexpr bool band_outlet(module_kind kind, unsigned outlet) noexcept {
    return has_band(kind) && (outlet == source_taps::band || outlet == source_taps::rest);
  }

  bool isolate(drawing_data&) noexcept;
  void prepare(module_kind, unsigned count = limits::voices, table_workspace* = nullptr);
  void replace_drawing(const module_spec&, stroke, drawing_data&) noexcept;
  void reset(unsigned slot, phase_mode mode = phase_mode::reset, unsigned seed = 0) noexcept;
  void inherit(unsigned slot, const source_voices& previous) noexcept;
  void split(unsigned slot, const source_voices& previous, module_kind) noexcept;

  void render(
      unsigned slot,
      module_view,
      const render_slice&,
      const source_input*,
      source_output&,
      stroke scope = stroke::shared,
      unsigned outlet = 0,
      bool split = false
  ) noexcept;
  void mix(
      unsigned slot, module_view, const render_slice&, const source_output&, source_destinations
  ) noexcept;

  bool has_phase(unsigned slot, module_kind kind) const noexcept {
    return is_oscillator(kind) && oscillator(slot, kind).has_phase();
  }

  oscillator_clock clock(unsigned slot, module_kind kind) const noexcept {
    return oscillator(slot, kind).clock();
  }

  std::span<const oscillator_launch> launch(unsigned slot, module_kind kind) const noexcept {
    if (!is_oscillator(kind)) {
      return {};
    }
    return oscillator(slot, kind).launch();
  }

  std::array<double, 2> ring_times(unsigned slot) const noexcept {
    const auto& bank = engines.get<partial_source>(slot);
    return {bank.age, bank.selected_age};
  }

  void tap_contact(unsigned slot, unsigned rows) noexcept {
    engines.get<contact_source>(slot).press(rows);
  }

  sample_source& sample(unsigned slot) noexcept {
    return engines.get<sample_source>(slot);
  }

  struct table_meter {
    double x, y, returning;
    table_passband pass;
    double group_x, group_y, group_returning;
  };

  table_meter head(unsigned slot) const noexcept {
    const auto position = engines.get<oscillator_bank>(slot).position();
    const auto& heads = edits->notes[slot].heads;
    const auto& group = heads.group.positions.front();
    return {
        position.x,
        position.y,
        heads.main.returning(),
        position.pass,
        group.x,
        group.y,
        heads.group.path.returning()
    };
  }

  double cursor(unsigned slot) const noexcept {
    return outputs[slot].cursor;
  }
};

} // namespace knf::dsp
