#pragma once

#include "knf/math/fft.hpp"

#include <algorithm>
#include <array>
#include <span>

namespace knf::dsp {

// Overlap-save for the taps from Width onwards. Each result is needed
// one block later, so the transform never delays the direct path. With
// a real impulse the real and imaginary inputs are independent channels.
template <unsigned Width, unsigned End> class fir_tail {
  static constexpr unsigned size = 2 * Width;
  static constexpr unsigned parts = (End - 1) / Width;
  using bins = std::array<fft::bin, size>;
  using block = std::array<fft::bin, Width>;

public:
  struct kernel {
    std::array<bins, parts> data;
    bins sum;
    unsigned count, end, done;

    void start(unsigned length) noexcept {
      count = done = 0;
      end = length ? std::min(parts, (length - 1) / Width) : 0;
    }

    bool complete() const noexcept {
      return count == end;
    }

    void add(const auto& cut) noexcept {
      auto& h = data[count++];
      for (unsigned i = 0; i < Width; ++i) {
        h[i] = {cut[count * Width + i] / size, 0};
      }
      std::fill(h.begin() + Width, h.end(), fft::bin{});
      fft::forward(h);
    }
  };

  void reset() noexcept {
    previous.fill({});
    output.fill({});
    next = valid = 0;
  }

  fft::bin step(unsigned i, fft::bin x) noexcept {
    const unsigned at = i % Width;
    history[next][at] = previous[at];
    history[next][at + Width] = previous[at] = x;
    return output[at];
  }

  // All but the newest input are already available. Accumulate their
  // products throughout this block, including those of a replacement
  // being built. Only the last transform needs to wait for the input.
  void advance(kernel& k, unsigned frames) noexcept {
    if (!k.count) {
      return;
    }
    const unsigned last = std::min(valid, k.count - 1) * frames / Width;
    if (!k.done) {
      k.sum.fill({});
    }
    for (unsigned p = k.done + 1; p <= last; ++p) {
      multiply(k.sum, history[(next + parts - p) % parts], k.data[p]);
    }
    k.done = last;
  }

  void finish(kernel& from, kernel* to, float mix, float step) noexcept {
    fft::forward(history[next]);
    convolve(from);
    std::copy(from.sum.begin() + Width, from.sum.end(), output.begin());
    if (to) {
      convolve(*to);
      for (unsigned i = 0; i < Width; ++i) {
        auto& [l, r] = output[i];
        const auto [a, b] = to->sum[Width + i];
        const float fraction = mix + (i + 1) * step;
        l += fraction * (a - l);
        r += fraction * (b - r);
      }
    }
    valid = std::min(parts, valid + 1);
    next = (next + 1) % parts;
  }

private:
  std::array<bins, parts> history;
  block previous, output;
  unsigned next, valid;

  static void multiply(bins& sum, const bins& in, const bins& h) noexcept {
    for (unsigned i = 0; i < size; ++i) {
      const auto [l, r] = in[i];
      const auto [a, b] = h[i];
      sum[i].real += l * a - r * b;
      sum[i].imag += l * b + r * a;
    }
  }

  void convolve(kernel& k) noexcept {
    if (!k.count) {
      k.sum.fill({});
      return;
    }
    advance(k, Width);
    multiply(k.sum, history[next], k.data[0]);
    fft::inverse(k.sum);
    k.done = 0;
  }
};

} // namespace knf::dsp
