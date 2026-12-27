#pragma once

#include "check.hpp"
#include "knf/patch/patch.hpp"

namespace fixture {

inline knf::patch simple_patch() {
  using namespace knf;
  patch sound;
  auto& layer = sound.parts.emplace_back();
  layer.settings.id = 1;
  layer.amp.id = 2;
  layer.sources.push_back({module_spec(module_kind::osc, 3)});
  return sound;
}

inline unsigned parameter(knf::module_kind kind, std::string_view name) {
  const auto* p = knf::port(kind, name);
  CHECK(p);
  return unsigned(p - knf::ports(kind).data());
}

} // namespace fixture
