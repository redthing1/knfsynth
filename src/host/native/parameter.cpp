#include "host/native/parameter.hpp"

#include <algorithm>
#include <cmath>

namespace knf::host {
namespace {
#include "parameters.inc"

static_assert(std::atomic<double>::is_always_lock_free);
constexpr auto& lane = *port(module_kind::macro, "value");
} // namespace

parameter::parameter(
    unsigned number,
    node_id target,
    module_kind kind,
    const port_info& info,
    const player::program& graph
)
    : id(number), node(target), field(&info), port(unsigned(&info - ports(kind).data())),
      display(&controls[unsigned(kind)][port]) {
  label = display->name;
  low = coordinate(info.minimum);
  extent = coordinate(info.maximum) - low;
  if (target) {
    const auto actual = graph.find(target)->base[info.field];
    value = std::make_shared<std::atomic<double>>(actual);
  }
}

const port_info& parameter::domain() const noexcept {
  return node == ids::main ? *field : lane;
}

double parameter::coordinate(double actual) const noexcept {
  if (display->center_scale) {
    return std::asinh(actual / display->center_scale);
  }
  return display->log ? std::log(actual) : actual;
}

double parameter::to_host(double actual) const noexcept {
  if (field == &domain()) {
    return actual;
  }
  return std::clamp((coordinate(actual) - low) * lane.maximum / extent, 0., lane.maximum);
}

double parameter::from_host(double position) const noexcept {
  if (field == &domain()) {
    return position;
  }
  const auto& control = *field;
  if (position <= 0.) {
    return control.minimum;
  }
  if (position >= lane.maximum) {
    return control.maximum;
  }

  const double x = low + extent * (position / lane.maximum);
  double actual = x;
  if (display->center_scale) {
    actual = display->center_scale * std::sinh(x);
  } else if (display->log) {
    actual = std::exp(x);
  }
  if (control.discrete) {
    actual = std::floor(x + .5);
  }
  return std::clamp(actual, control.minimum, control.maximum);
}

} // namespace knf::host
