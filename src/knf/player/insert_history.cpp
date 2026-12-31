#include "knf/player/insert_history.hpp"

#include <algorithm>
#include <bit>
#include <cassert>

namespace knf::player {

void insert_history::select(insert_range range) noexcept {
  if (target != range) {
    target = range;
    clear();
  }
}

void insert_history::clear() noexcept {
  first = end = valid = audible = 0;
}

void insert_history::begin(unsigned frames) noexcept {
  const auto size = unsigned(data.size());
  assert(std::has_single_bit(size) && frames <= size);
  audible -= std::min(audible, frames);
  first = end;
  const unsigned head = std::min(size - first, frames);
  std::fill_n(data.begin() + first, head, frame{});
  std::fill_n(data.begin(), frames - head, frame{});
  end = (first + frames) & (size - 1);
  valid = std::min(size, valid + frames);
}

unsigned insert_history::copy_to(std::span<float> output) const noexcept {
  const auto size = unsigned(data.size());
  if (!audible || output.size() < 4 * size) {
    return 0;
  }

  bool stereo = false;
  const auto missing = size - valid;
  for (unsigned i = 0; i < 4; ++i) {
    std::fill_n(output.data() + size * i, missing, 0.f);
  }

  for (unsigned i = missing; i < size; ++i) {
    const auto& [in, out] = data[(end + i) & (size - 1)];
    stereo |= in[0] != in[1] || out[0] != out[1];
    output[i] = in[0];
    output[i + size] = out[0];
    output[i + 2 * size] = in[1];
    output[i + 3 * size] = out[1];
  }
  return (stereo ? 4 : 2) * size;
}

} // namespace knf::player
