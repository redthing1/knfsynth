#pragma once

#include <cstdint>
#include <functional>
#include <memory>
#include <string>
#include <string_view>

namespace knf::host::editor {
struct extent {
  uint32_t width{1180}, height{764};
};

inline constexpr extent minimum{720, 530};

std::string page();
bool patch_filename(std::string_view) noexcept;

class view {
public:
  using receiver = std::function<std::string(std::string_view)>;
  static std::unique_ptr<view> create(receiver);
  virtual ~view() = default;

  virtual bool parent(uintptr_t handle) = 0;
  virtual void resize(extent) = 0;
  virtual void show(bool) = 0;

  void message(std::string_view) noexcept;
  bool drop_patch(const char* path) noexcept;
  void terminated() noexcept;
  virtual void reply(const std::string&) = 0;

protected:
  explicit view(receiver);
  virtual void load() = 0;
  virtual void save(std::string name, std::string text) = 0;

private:
  receiver receive;
  std::string pending_drop;
  bool recovering{};
};
} // namespace knf::host::editor
