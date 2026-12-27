#pragma once

#include "knf/dsp/effects/effect.hpp"
#include "knf/dsp/sources/source.hpp"
#include "knf/patch/pattern.hpp"
#include "knf/player/modulation.hpp"
#include "knf/player/repeat.hpp"

#include <map>
#include <memory>

namespace knf::player {

struct source {
  target controls;
  int feeds = -1;
  bool receives = false;
  std::vector<dsp::source_state> voices;

  explicit source(const module_spec& spec) : controls(spec) {}
};

struct insert {
  target controls;
  target* amp{};
  std::vector<dsp::effect_state> memory;
  std::vector<dsp::filter_change> changes;

  explicit insert(const module_spec& spec) : controls(spec) {}

  void prepare(unsigned channels);
  void reset(unsigned channel) noexcept;
  void run(
      unsigned channel, module_view, double key, double rate, std::span<float> audio
  ) noexcept;
};

struct path {
  const part& data;
  const module_spec* rule{};
  target amp;
  std::vector<source> sources;
  std::vector<insert> inserts;

  explicit path(const part& p) : data(p), amp(p.amp) {}

  node_id input() const noexcept {
    return rule && rule->base.on ? rule->id : 0;
  }

  void reset(unsigned voice) noexcept;
};

struct edit {
  node_id id;
  unsigned port;
  stroke scope;
  std::optional<double> value;
};

enum class edit_result {
  rejected,
  applied,
  mode_changed,
  timing_changed,
  rule_changed,
  input_changed
};

// the patch owns all settings. paths point into that storage for their whole
// lifetime. only a structural edit needs another program.
class program {
  struct entry {
    module_spec* module;
    target* destination;
    double depth_limit{};
    source* generator{};
    insert* processor{};
    node_id pad{};
  };

  patch sound;
  pattern sequence;
  std::map<node_id, entry> index;
  std::vector<path> paths;
  std::vector<repeat_rule> repeats;
  std::vector<insert> bus;
  target echo, output;

  program(patch&&, pattern&&);
  bool add(module_spec&, target* destination = nullptr);
  bool build();
  bool build_path(part&);
  bool build_routes();
  bool valid_phrase(const phrase&) const noexcept;
  bool valid_holds(std::span<const step::hold>) const noexcept;

  friend class instrument;

public:
  program(const program&) = delete;
  program& operator=(const program&) = delete;
  static bool validate(patch, pattern);
  static std::unique_ptr<program> prepare(patch, pattern = {});

  const patch& settings() const noexcept {
    return sound;
  }

  const pattern& preview() const noexcept {
    return sequence;
  }

  std::span<const path> parts() const noexcept {
    return paths;
  }

  std::span<const repeat_rule> rules() const noexcept {
    return repeats;
  }

  const module_spec* find(node_id) const noexcept;
  const pad* find_pad(node_id) const noexcept;
  const step* find_step(node_id) const noexcept;
  edit_result set(const edit&) noexcept;
  bool exchange_holds(node_id, std::vector<step::hold>&) noexcept;
  bool exchange_drawing(node_id, stroke, drawing_data&) noexcept;
};

} // namespace knf::player
