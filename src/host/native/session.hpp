#pragma once
#include "host/native/device.hpp"
#include "host/native/waves.hpp"
#include "knf/player/keyboard.hpp"

#include <atomic>
#include <bitset>
#include <memory>
#include <optional>
#include <utility>

namespace knf::host {
enum class audition_scope { none, parts, sound };

// host IDs are permanent. wire offsets into the player may change on every build.
struct parameter {
  unsigned id{};
  std::string label;
  node_id node{};
  const port_info* field{};
  unsigned port{};

  // a live binding can outlast the graph that first exposed it. the main
  // thread owns all references. playback only reads or writes the cell.
  using binding = std::shared_ptr<std::atomic<double>>;
  binding value;

  double read() const noexcept {
    return value ? value->load(std::memory_order_relaxed) : field->initial;
  }

  void write(double next) noexcept {
    value->store(next, std::memory_order_relaxed);
  }

  player::edit current() const noexcept;
};

struct version {
  uint64_t preset{}, revision{};
};

class sound {
  friend class session;
  friend class performance;
  static constexpr std::pair<unsigned, std::string_view> outputs[] = {
      {1, "level"}, {2, "stereo"}, {3, "tune"}
  };

  struct sample_set {
    document::recordings audio;
    std::string rows;
  };

  std::shared_ptr<sample_set> samples;
  const device kind;
  bool linked{};
  std::string file;
  wave_sources waves;
  std::string editor_view;
  std::unique_ptr<player::program> graph;
  std::vector<player::phase_copy> phases;
  version stamp{};

  void bind(parameter&, unsigned id, node_id, module_kind, std::string_view key);
  sound(std::string, document::result, std::shared_ptr<sample_set>, bool, const wave_sources&);
  bool can_link(std::string_view body, std::size_t reserved);
  bool same_device(const document::result&) const noexcept;
  bool matches(const document::result&) const noexcept;

public:
  static constexpr unsigned control_count = std::size(outputs) + limits::macro_slots;
  std::array<parameter, control_count> parameters;
  const std::vector<document::pad_name> pads;

  version identity() const noexcept {
    return stamp;
  }

  static std::unique_ptr<sound> open(
      std::optional<device>,
      std::string,
      const wave_sources& waves = {},
      sound* previous = nullptr,
      const document::table_cache* tables = nullptr
  );
  std::string save() const;
  const parameter* find(unsigned id) const noexcept;
};

// a performance owns continuous time and held keys across patch edits.
class performance {
  friend class session;
  std::unique_ptr<player::instrument> synth;
  sound* active{};
  uint64_t generation{};
  player::channel_controls physical;
  audition_scope listening{};

  void apply_parameters() noexcept;
  void use(sound&) noexcept;

public:
  player::keyboard keys;

  bool playing() const noexcept {
    return bool(synth);
  }

  version identity() const noexcept {
    return active->identity();
  }

  player::instrument& player() noexcept {
    return *synth;
  }

  unsigned apply_binding(const parameter::binding&) noexcept;
  bool set(unsigned id, double value) noexcept;
  void play(std::span<const player::key_action>) noexcept;
  void audition(std::unique_ptr<player::program>& trial, audition_scope scope) noexcept;
  void end_audition() noexcept;
  void restore_expression() noexcept;
  void reset() noexcept;
};

struct revision_options {
  bool reuse{};
  std::vector<player::phase_copy> phases{};
  std::bitset<sound::control_count> follow{};
};

class session {
  const std::optional<device> fixed;
  std::unique_ptr<sound> selected, retained;
  std::atomic<sound*> queued{};
  performance output;
  document::table_cache tables;

  void retain_tables(const player::program&);

  bool replace_queued(sound&);
  bool offer(std::unique_ptr<sound>, bool restart);

public:
  explicit session(std::optional<device> fixed = {}) : fixed(fixed) {}

  bool switchable() const noexcept {
    return !fixed;
  }

  session(const session&) = delete;
  session& operator=(const session&) = delete;

  bool load(std::string file, const wave_sources& waves = {});
  bool revise(std::string file, revision_options options = {}, const wave_sources& waves = {});
  bool remember(std::string file, const wave_sources& waves = {});
  drawing_data* last_table(node_id, stroke) noexcept;
  void remember_view(std::string state);
  std::unique_ptr<player::program> prepare_audition(
      std::string_view file, bool reuse, audition_scope scope, const wave_sources& waves = {}
  ) const;
  parameter::binding publish(const player::edit&) noexcept;
  bool activate(double sample_rate, player::note_listener* listener = nullptr);
  void deactivate() noexcept;

  const sound& current() const noexcept {
    return *selected;
  }

  // only the audio thread can take a pending sound while activated.
  performance& begin_block() noexcept;
};
} // namespace knf::host
