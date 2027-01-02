#pragma once

#include "knf/dsp/effects/dynamics.hpp"
#include "knf/player/gates.hpp"
#include "knf/player/mixer.hpp"

#include <array>
#include <optional>

namespace knf::player {

struct phase_copy {
  node_id to, from;
};

// read on the same thread as render. the voice belongs to the player and is
// valid only until the next event, edit or render call.
struct snapshot {
  const voice* current;
  frame now;
  double position, pitch, peak;
  unsigned count;
  bool running;
  int step;
  double host_bpm;
};

struct stack_meter {
  double pitch, pan;
};

struct part_meter {
  double age, gate, pitch, beats;
  int key, velocity;
  bool newest;
  std::span<const stack_meter> stack{};
  unsigned member{};
};

struct meter_sink : modulation_sink {
  virtual void active(node_id, part_meter) noexcept = 0;
  virtual void resolved(node_id, unsigned port, double value) noexcept = 0;
  virtual void decay(node_id, double age, double selected) noexcept = 0;
  virtual void table(node_id, const dsp::source_voices::table_meter&, bool moving) noexcept = 0;
  virtual void launch(node_id, std::span<const dsp::oscillator_launch>) noexcept = 0;
  virtual void tuning(node_id, double phase, double hz) noexcept = 0;
  virtual void cursor(node_id, double) noexcept = 0;
  virtual void phases(node_id, std::span<const double>) noexcept = 0;
  virtual void frozen(node_id, std::array<unsigned, 2> frames) noexcept = 0;
  virtual void grains(
      node_id, std::span<const dsp::sample_source::grain>, unsigned struck
  ) noexcept = 0;
  virtual void variation(node_id, unsigned step, unsigned held) noexcept = 0;
  virtual void excursion(node_id, double low, double high) noexcept = 0;
  virtual void captured(node_id, dsp::receive_tape::window) noexcept = 0;
  virtual void levels(node_id, double input, double output) noexcept = 0;
  virtual void balance(node_id, double dry_energy, double wet_energy) noexcept = 0;
  virtual void compression(node_id, const dsp::compression_meter&) noexcept = 0;
  virtual void lift(node_id, const dsp::lift_meter&) noexcept = 0;
  virtual void imprint(node_id, const dsp::imprint_meter&) noexcept = 0;
  virtual void outlets(node_id, std::span<const double>) noexcept = 0;
  virtual void filter(node_id, const dsp::filter_peaks&) noexcept = 0;
  virtual void ringing(node_id, const dsp::modal_energy&) noexcept = 0;
  virtual ~meter_sink() = default;
};

class instrument {
  const double rate;
  note_listener* events;
  gates played;
  frame now{};
  frame control_start{}, control_end{};
  double sampled_beat{}, sampled_seconds{};

  channel_controls live;

  std::unique_ptr<program> loaded;
  std::optional<edit> held_switch;
  timeline clock;
  project_clock project;
  voices notes;
  std::array<key_state, limits::held_keys> selected;
  mixer mix;
  renderer render_path;
  part_audio part_buffer;
  std::array<std::optional<unsigned>, limits::parts> measured;
  motion controllers;
  voice* latest{};
  modulation_frame tail;
  std::optional<double> tail_pressure;
  bool have_tail{};

  void fire(note, const step*, key_owner) noexcept;
  void end_auditions() noexcept;
  void initialize(voice*, const step*) noexcept;
  bool receive(note) noexcept;
  void audition_contact(const voice&) noexcept;
  void audition_repeat(note, unsigned step) noexcept;
  void replay(
      const key_state&, const repeat_rule* = nullptr, unsigned repeat_step = 0
  ) noexcept;
  bool direct(node_id pad, node_id except = 0) const noexcept;
  void resume_direct(const program* previous, node_id disabled = 0) noexcept;
  void release_rule(node_id, std::optional<pad_stroke> input = {}) noexcept;
  void change_strokes(const path&) noexcept;
  void end_cycle(repeat_rule&, std::optional<beat_span> at = {}) noexcept;
  void expire_inputs() noexcept;
  void reconcile_ties() noexcept;
  beat_span beats() const noexcept;
  void align_rules(beat_span previous) noexcept;
  void separate_rule(
      node_id, const repeat_rule*, const repeat_rule&, unsigned capacity
  ) noexcept;
  void transfer_rules(program&, std::span<const phase_copy>) noexcept;
  bool clocked_input() const noexcept;
  unsigned trigger_rules(unsigned frames) noexcept;
  void advance_rules(unsigned frames) noexcept;
  double key_pitch(const voice&, double time) const noexcept;
  double sounding_pitch(const voice&, double key) const noexcept;

  double current_pitch(const voice& note) const noexcept {
    return sounding_pitch(note, key_pitch(note, now));
  }

  void begin_interval() noexcept;
  shared_controls shared() noexcept;
  bool play_voice(voice&, const render_time&, unsigned pass) noexcept;
  void reschedule() noexcept;
  void transfer(program& next, std::span<const phase_copy>) noexcept;

public:
  static constexpr double minimum_rate = dsp::minimum_rate;
  static constexpr double maximum_rate = dsp::maximum_rate;

  explicit instrument(double sample_rate, note_listener* listener = nullptr);

  const program* current() const noexcept {
    return loaded.get();
  }

  channel_controls expression() const noexcept {
    return live;
  }

  // prepare off the audio thread. keep the returned program until it is safe to destroy.
  std::unique_ptr<program> install(
      std::unique_ptr<program> next,
      bool restart = true,
      std::span<const phase_copy> phases = {}
  ) noexcept;
  bool set(const edit&) noexcept;
  // exchange leaves the previous storage with the caller for off-thread disposal.
  bool exchange_phrase(phrase&) noexcept;
  bool exchange_holds(node_id, std::vector<held_value>&) noexcept;
  // hand back the material safe to retire. a short transition may still own the last drawing.
  bool replace_drawing(node_id, stroke, drawing_data&) noexcept;

  void note_on(note, bool when_idle = false, unsigned repeat_step = 0) noexcept;
  void note_off(node_id id = 0, bool cut = false) noexcept;
  void pitch_bend(double semitones) noexcept;
  void aftertouch(double value) noexcept;
  void key_pressure(node_id id, std::optional<double> value) noexcept;
  void key_sustain(node_id id) noexcept;
  void key_tuning(node_id id, double semitones) noexcept;
  void mod_wheel(double value) noexcept;
  void sync(transport) noexcept;
  void loop(bool play) noexcept;
  void panic() noexcept;
  void reset() noexcept;
  void solo(const solo_selection&) noexcept;

  void solo(node_id id) noexcept {
    solo(solo_selection{{id}});
  }

  void compare_power(node_id, stroke = stroke::shared) noexcept;
  void freeze(node_id, bool down) noexcept;
  void listen(
      node_id, unsigned outlet = 0, double hz = 0, contact_selection strike = {}
  ) noexcept;
  bool listen_cycle(node_id, drawing_data&, contact_selection strike = {}) noexcept;

  unsigned held_audio(node_id id, std::span<float> samples) const noexcept;

  insert_history& trace() noexcept {
    return mix.observed;
  }

  unsigned recent_frames() const noexcept {
    return mix.recent_frames();
  }

  void render(std::span<float> left, std::span<float> right) noexcept;
  snapshot inspect(node_id pad = 0) const noexcept;
  snapshot read_meters(meter_sink&, node_id pad) noexcept;
};

} // namespace knf::player
