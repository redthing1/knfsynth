#pragma once

#include "document/document.hpp"

#include <memory>
#include <optional>

struct yyjson_val;

namespace knf::host {

// a compact file borrows immutable sample rows by position. keep the original
// doubles for recall separately from the player's float cycles.
class wave_sources {
  struct row;
  using entry = std::shared_ptr<const row>;
  std::vector<entry> rows;
  std::vector<const wavetable::cycle*> values;
  std::size_t extra{};

  static entry read(uint64_t id, yyjson_val* samples);
  bool append(const entry&);

public:
  static wave_sources opened(std::string_view file);
  static std::optional<wave_sources> receive(
      yyjson_val* packet, const wave_sources& saved, const wave_sources& draft
  );

  document::cycle_rows cycles() const noexcept {
    return values;
  }

  std::size_t reserved() const noexcept {
    return extra;
  }

  std::string restore(std::string file) const;
};
} // namespace knf::host
