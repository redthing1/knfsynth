#pragma once

#include <type_traits>
#include <utility>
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

  void reset(unsigned index, auto... options) noexcept {
    visit(index, [&](auto& model) {
      if constexpr (requires { model.reset(options...); }) {
        model.reset(options...);
      } else {
        model = {};
      }
    });
  }

  void inherit(unsigned index, auto& previous) noexcept {
    std::visit(
        [&](auto& items) {
          using bank = std::remove_reference_t<decltype(items)>;
          auto& old = std::get<bank>(previous.storage)[index];
          if constexpr (std::is_nothrow_copy_assignable_v<typename bank::value_type>) {
            items[index] = old;
          } else {
            // the retiring graph takes back our empty delay line. neither
            // buffer may be copied or released from the audio callback.
            static_assert(std::is_nothrow_swappable_v<typename bank::value_type>);
            std::swap(items[index], old);
          }
        },
        storage
    );
  }
};

} // namespace knf::dsp
