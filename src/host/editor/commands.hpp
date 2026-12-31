#pragma once
#include "host/native/session.hpp"

#include <optional>
#include <variant>

namespace knf::host {
struct gesture_sink {
  virtual void begin(unsigned id) noexcept = 0;
  virtual void value(unsigned id, double value) noexcept = 0;
  virtual void end(unsigned id) noexcept = 0;
  virtual ~gesture_sink() = default;
};

namespace editor {
struct press {
  player::note key;
  bool when_idle;
  unsigned repeat_step{};
};

struct release {
  node_id handle;
  bool cut;
};

struct key_expression {
  enum kind { pressure, tuning } type;

  node_id handle;
  std::optional<double> value;
};

struct audition {
  audition_scope scope;
  std::unique_ptr<player::program> graph;
};

struct preview {
  bool play;
};

struct listen {
  node_id id;
  unsigned outlet;
  drawing_data cycle{};
  double frequency{};
  player::contact_selection strike{};
};

struct solo {
  node_id id;
};

struct compare_power {
  node_id id;
  stroke scope;
};

struct freeze {
  node_id id;
  bool down;
};

struct expression {
  enum kind { bend, pressure, wheel } type;

  double value;
};

struct control {
  player::edit edit;
  parameter::binding published{};
};

struct shape {
  node_id target;
  stroke local;
  drawing_data data;

  void apply(player::instrument& synth) noexcept {
    synth.replace_drawing(target, local, data);
  }
};

struct audition_edits {
  std::vector<std::variant<player::edit, shape>> values;
  std::optional<std::vector<player::edit>> restore;
};

struct holds {
  node_id target;
  std::vector<held_value> values;
};

enum class signal { finish, release_keys, end_audition, panic, close };
using action = std::variant<
    control,
    shape,
    holds,
    std::unique_ptr<phrase>,
    press,
    release,
    key_expression,
    audition,
    audition_edits,
    preview,
    listen,
    solo,
    compare_power,
    freeze,
    expression,
    signal>;

// one producer on the main thread and one consumer at the block boundary.
// the reader stops at the published cursor even if a drag is still in progress.
class commands {
  static constexpr unsigned capacity = 1024;

  struct item {
    version stamp;
    action command;
  };

  std::array<item, capacity> items{};
  std::atomic<unsigned> written{}, read{};
  std::array<unsigned, sound::control_count> touched{};
  unsigned held{}, retired{};
  uint64_t preset{};

  // editor keys and keys from the track have different owners.
  std::array<node_id, limits::held_keys> down{};
  unsigned count{};
  void lift(performance&) noexcept;
  void finish(gesture_sink&) noexcept;
  void apply(action&, performance&, gesture_sink&, bool current) noexcept;

public:
  bool send(session&, action) noexcept;
  void consume(performance&, gesture_sink&) noexcept;
};
} // namespace editor
} // namespace knf::host
