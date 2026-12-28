#pragma once

#include "knf/dsp/block.hpp"
#include "knf/player/program.hpp"

#include <array>
#include <span>

namespace knf::player {

struct monitor {
  node_id probe{};
  bool upper{};
  node_id solo{};
  bool measure = true;
};

template <unsigned Channels> class insert_renderer {
  using signal = std::array<dsp::sample_block*, Channels>;

public:
  struct block {
    signal audio, tap;
    unsigned offset, frames;
    double rate, pitch;
    stroke scope = stroke::shared;
  };

  bool process(
      std::span<insert> chain, const block& io, const monitor& listen, auto read
  ) noexcept {
    pass<decltype(read)> render{io, listen, read};
    render.play(chain, io.audio, scratch.data());
    return render.tapped;
  }

private:
  // all siblings reuse one buffer. each depth needs at least one sum
  // and two returns in the prepared chain.
  struct split {
    std::array<dsp::sample_block, Channels> branch, sum;
  };

  static constexpr auto depth_limit = std::max(limits::chain, limits::bus) / 3;
  std::array<split, depth_limit> scratch;

  struct stage {
    insert& node;
    std::span<insert> children;
  };

  static stage next(std::span<insert>& chain) noexcept {
    auto& node = chain.front();
    auto children = chain.subspan(1, node.extent - 1);
    chain = chain.subspan(node.extent);
    return {node, children};
  }

  template <class Read> struct pass {
    const block& io;
    const monitor& listen;
    Read& read;
    bool tapped{};

    void capture(const signal& audio) noexcept {
      for (unsigned ch = 0; ch < Channels; ++ch) {
        std::copy_n(audio[ch]->begin(), io.frames, io.tap[ch]->begin());
      }
      tapped = true;
    }

    void run(insert& node, const signal& audio, const signal* input = nullptr) noexcept {
      const auto model = read(node.controls);
      for (unsigned ch = 0; ch < Channels; ++ch) {
        std::span<const float> source;
        if (input) {
          source = {(*input)[ch]->data(), io.frames};
        }
        node.processor.process(
            io.offset + ch,
            model,
            io.pitch,
            io.rate,
            {audio[ch]->data(), io.frames},
            source,
            listen.measure
        );
      }
    }

    void play(std::span<insert> steps, const signal& audio, split* work) noexcept {
      while (!steps.empty()) {
        auto [node, paths] = next(steps);
        const auto& spec = node.controls.spec();
        const bool before = !paths.empty() && listen.upper;
        if (paths.empty()) {
          run(node, audio);
        } else {
          if (before && listen.probe == spec.id) {
            capture(audio);
          }
          if (spec.values(io.scope).on()) {
            mix(node, paths, audio, work);
          }
        }
        if (!before && listen.probe == spec.id) {
          capture(audio);
        }
      }
    }

    void mix(insert& node, std::span<insert> paths, const signal& audio, split* work) noexcept {
      signal wet, branch;
      for (unsigned ch = 0; ch < Channels; ++ch) {
        wet[ch] = &work->sum[ch];
        branch[ch] = &work->branch[ch];
        std::fill_n(wet[ch]->begin(), io.frames, 0.f);
      }

      while (!paths.empty()) {
        auto [lane, effects] = next(paths);
        const auto& settings = lane.controls.spec();
        const bool on = settings.values(io.scope).on();
        if (!on && !listen.probe) {
          continue;
        }

        // the tap precedes the fader. a new path can be heard and adjusted
        // while it is still silent in the mix.
        const signal& path = effects.empty() ? audio : branch;
        if (!effects.empty()) {
          for (unsigned ch = 0; ch < Channels; ++ch) {
            std::copy_n(audio[ch]->begin(), io.frames, branch[ch]->begin());
          }
          play(effects, branch, work + 1);
        }
        if (listen.probe == settings.id) {
          capture(path);
        }
        if (on) {
          run(lane, wet, &path);
        }
      }
      run(node, audio, &wet);
    }
  };
};

} // namespace knf::player
