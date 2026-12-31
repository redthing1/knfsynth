#include "host/wasm/banks.hpp"

#include <cmath>

namespace knf::host {
namespace {

// the transport carries one fixed-width row of levels and phases per point.
// the checked shape applies exactly the same musical limits as a saved bank.
bool read_bank(std::span<const double>& input, drawing_data& out) {
  if (input.size() < 3) {
    return false;
  }
  const auto fits = [](double x, unsigned limit) {
    return x >= 1 && x <= limit && x == std::trunc(x);
  };
  if (!fits(input[0], limits::partials) || !fits(input[1], limits::frames) ||
      !(input[2] == 0 || input[2] == 1)) {
    return false;
  }
  const auto count = unsigned(input[0]);
  const auto frames = unsigned(input[1]);
  const bool rings = input[2] == 1;
  const auto size = 3 + (2 + unsigned(rings)) * count + frames * (1 + 2 * count);
  if (input.size() < size) {
    return false;
  }

  auto data = input.data() + 3;
  input = input.subspan(size);
  const auto row = [&](std::vector<double>& values) {
    values.assign(data, data + count);
    data += count;
  };
  partial_bank bank;
  row(bank.offsets);
  bank.group.reserve(count);
  for (unsigned i = 0; i < count; ++i) {
    const double bit = *data++;
    // preserve a rejected slot so later banks keep their reference numbers.
    if (bit != 0 && bit != 1) {
      return true;
    }
    bank.group.push_back(std::uint8_t(bit));
  }
  if (rings) {
    row(bank.rings);
  }
  bank.points.resize(frames);
  for (auto& point : bank.points) {
    point.at = *data++;
    row(point.levels);
    row(point.phases);
  }

  out = make_drawing(std::move(bank));
  return true;
}
} // namespace

bool append_banks(std::span<const double> data, std::vector<drawing_data>& entries) {
  while (!data.empty()) {
    if (!read_bank(data, entries.emplace_back())) {
      return false;
    }
  }
  return true;
}
} // namespace knf::host
