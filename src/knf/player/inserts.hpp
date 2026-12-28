#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/effects/resonator.hpp"
#include "knf/player/program.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <span>

namespace knf::player {

struct monitor {
  node_id probe{};
  // zero monitors the main signal. further outlets belong to the module.
  unsigned outlet{};
  node_id solo{};
  bool measure = true;
};

template <unsigned Channels> class insert_renderer {
public:
  using signal = std::array<dsp::sample_block*, Channels>;

  struct block {
    signal audio, tap;
    unsigned slot, frames;
    double rate, pitch;
    stroke scope = stroke::shared;
    std::span<const signal> inputs{};
    bool before_amp{};
    std::span<const dsp::sample_block> taps{};
    double bpm{};
  };

  bool process(
      std::span<insert> chain, const block& io, const monitor& listen, auto read
  ) noexcept {
    pass<decltype(read)> render{io, listen, read};
    render.play(chain, io.audio, scratch.data());
    return render.tapped;
  }

private:
  // each split needs a mixer and two paths. the optional first group
  // mixer can start with just one named path beside the direct sum.
  struct split {
    std::array<dsp::sample_block, Channels> branch, sum;
  };

  static constexpr auto depth_limit = (std::max(limits::chain, limits::bus) + 1) / 3;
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

    bool monitoring(const module_spec& spec, std::span<const insert> children) const noexcept {
      if (!listen.probe) {
        return false;
      }
      if (spec.kind() == module_kind::lane && spec.id == listen.probe) {
        return true;
      }
      return std::ranges::any_of(children, [&](const insert& child) {
        return child.controls.spec().id == listen.probe;
      });
    }

    bool active(insert& node, std::span<insert> children, bool preview = false) noexcept {
      auto& power = node.switches[io.slot];
      const auto& spec = node.controls.spec();
      if (spec.values(io.scope).on() || power.gain > 0 || preview ||
          monitoring(spec, children)) {
        power.sleeping = false;
        return true;
      }

      // retire the histories once the fade and any pre-fader audition end.
      if (!power.sleeping) {
        node.processor.reset(io.slot);
        for (auto& child : children) {
          child.reset(io.slot);
        }
        power = {0, true};
      }
      return false;
    }

    void run(
        insert& node,
        const signal& audio,
        std::span<dsp::sample_block* const> input = {},
        dsp::effect_probe probe = {}
    ) noexcept {
      dsp::effect_block block{audio, input, io.frames, listen.measure, probe, io.before_amp};
      block.bpm = io.bpm;
      if (node.driver && !io.taps.empty()) {
        block.driver = std::span(io.taps[*node.driver]).first(io.frames);
      }
      const auto model = read(node.controls);
      const double target = model.values.on();
      auto& gain = node.switches[io.slot].gain;
      if (gain < 0) {
        gain = target;
      }
      if (gain == target && gain > 0) {
        node.processor.process(io.slot, model, io.pitch, io.rate, block);
        return;
      }
      const bool bypassed = gain == 0 && target == 0;
      if (bypassed && !probe.outlet) {
        return;
      }

      // a fade needs both signals. a bypassed preview needs only the tap.
      // leave the dry signal in place and process a copy in either case.
      std::array<dsp::sample_block, Channels> processed;
      signal copy;
      for (unsigned ch = 0; ch < Channels; ++ch) {
        copy[ch] = &processed[ch];
        std::copy_n(audio[ch]->begin(), io.frames, processed[ch].begin());
      }
      block.audio = copy;
      node.processor.process(io.slot, model, io.pitch, io.rate, block);
      if (bypassed) {
        return;
      }

      const double step = 500. / io.rate;
      for (unsigned i = 0; i < io.frames; ++i) {
        gain = std::clamp(target, gain - step, gain + step);
        for (unsigned ch = 0; ch < Channels; ++ch) {
          auto& sample = (*audio[ch])[i];
          sample = float(std::lerp(double(sample), double(processed[ch][i]), gain));
        }
      }
    }

    void play(std::span<insert> steps, const signal& audio, split* work) noexcept {
      while (!steps.empty()) {
        auto [node, paths] = next(steps);
        const auto& spec = node.controls.spec();
        const bool here = listen.probe == spec.id;
        const bool before = here && !paths.empty() && listen.outlet;
        if (before) {
          capture(audio);
        }
        const bool wet =
            here && listen.outlet == dsp::stereo_block::wet_outlet && stereo_only(spec.kind());
        const bool ring = here && spec.kind() == module_kind::body && listen.outlet &&
                          listen.outlet <= dsp::resonator_state::listen_b;
        if (ring) {
          // a bypassed resonator has no individual rings to hear.
          for (auto* channel : io.tap) {
            std::fill_n(channel->begin(), io.frames, 0.f);
          }
        }
        dsp::effect_probe probe;
        if (wet || ring) {
          probe = {listen.outlet, io.tap};
          tapped = true;
        }
        if (active(node, paths, wet)) {
          if (paths.empty()) {
            run(node, audio, {}, probe);
          } else {
            mix(node, paths, audio, work);
          }
        }
        if (here && !before && !probe.outlet) {
          capture(audio);
        }
      }
    }

    void mix(insert& node, std::span<insert> paths, const signal& audio, split* work) noexcept {
      signal wet, branch;
      const bool grouped = node.controls.spec().kind() == module_kind::groups;
      for (unsigned ch = 0; ch < Channels; ++ch) {
        wet[ch] = &work->sum[ch];
        branch[ch] = &work->branch[ch];
        if (grouped) {
          const auto& direct = node.additive ? audio : io.inputs[0];
          std::copy_n(direct[ch]->begin(), io.frames, wet[ch]->begin());
        } else {
          std::fill_n(wet[ch]->begin(), io.frames, 0.f);
        }
      }

      unsigned index = node.input_offset;
      while (!paths.empty()) {
        auto [lane, effects] = next(paths);
        ++index;
        const auto& source = grouped ? io.inputs[index] : audio;
        const auto& settings = lane.controls.spec();
        if (!active(lane, effects)) {
          continue;
        }

        // the tap precedes the fader. a new path can be heard and adjusted
        // while it is still silent in the mix.
        const signal& path = effects.empty() ? source : branch;
        if (!effects.empty()) {
          for (unsigned ch = 0; ch < Channels; ++ch) {
            std::copy_n(source[ch]->begin(), io.frames, branch[ch]->begin());
          }
          play(effects, branch, work + 1);
        }
        if (listen.probe == settings.id) {
          capture(path);
        }
        run(lane, wet, path);
      }
      run(node, audio, wet);
    }
  };
};

} // namespace knf::player
