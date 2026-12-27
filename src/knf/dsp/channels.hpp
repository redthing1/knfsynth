#pragma once

#include <type_traits>
#include <variant>
#include <vector>

namespace knf::dsp {

// a module has one model for its entire lifetime. allocate its channels together
// during preparation so resetting or copying a note never changes the storage.
template <typename... Models> class channels {
  std::variant<std::vector<Models>...> storage;

public:
  template <typename Model> void prepare(unsigned count) {
    storage.template emplace<std::vector<Model>>(count);
  }

  unsigned size() const noexcept {
    return std::visit([](const auto& items) { return unsigned(items.size()); }, storage);
  }

  template <typename Model> Model& get(unsigned index) noexcept {
    return std::get<std::vector<Model>>(storage)[index];
  }

  template <typename Model> const Model& get(unsigned index) const noexcept {
    return std::get<std::vector<Model>>(storage)[index];
  }

  template <typename... Actions> void visit(unsigned index, Actions... actions) noexcept {
    struct visitor : Actions... {
      using Actions::operator()...;
    };

    const visitor apply{actions...};
    std::visit([&](auto& items) { apply(items[index]); }, storage);
  }

  void reset(unsigned index) noexcept {
    std::visit([index](auto& items) { items[index] = {}; }, storage);
  }

  void inherit(unsigned index, const channels& previous) noexcept {
    std::visit(
        [&](auto& items) {
          using bank = std::remove_reference_t<decltype(items)>;
          items[index] = std::get<bank>(previous.storage)[index];
        },
        storage
    );
  }
};

} // namespace knf::dsp
