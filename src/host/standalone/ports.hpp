#pragma once

#include <string>
#include <vector>

namespace knf::host::standalone {
struct port_list {
  std::vector<std::string> names;
  unsigned selected{};
};
} // namespace knf::host::standalone
