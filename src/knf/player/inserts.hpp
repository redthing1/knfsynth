#pragma once

#include "knf/dsp/block.hpp"
#include "knf/dsp/effects/cutoff.hpp"
#include "knf/dsp/effects/divider.hpp"
#include "knf/dsp/effects/resonator.hpp"
#include "knf/player/insert_history.hpp"
#include "knf/player/program.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <span>

namespace knf::player {

struct contact_selection {
  node_id hand{};
  unsigned mask{};
};

struct monitor {
  node_id probe{};
  // zero monitors the main signal. further outlets belong to the module.
  unsigned outlet{};
  node_id solo{};
  bool measure = true;
  insert_history* observed{};

  contact_selection strike{};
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

  struct result {
    bool tapped;
    unsigned depth;
  };

  result process(
      std::span<insert> chain, const block& io, const monitor& listen, auto read
  ) noexcept {
    pass<decltype(read)> render{io, listen, read, chain.data(), scratch.data(), sweeps};
    const unsigned depth = render.play(chain, io.audio);
    return {render.tapped, depth};
  }

  // the direct mix already owns its copy. advance the modulation chain
  // in place and deliver the current signal before any later processing.
  bool modulate(
      std::span<insert> chain,
      std::span<const modulation_stop> stops,
      const block& io,
      const monitor& listen,
      auto read,
      auto send
  ) noexcept
    requires(Channels == 1)
  {
    bool captured = false;
    unsigned played = 0;
    const auto through = [&](unsigned after) {
      if (played < after && !chain.empty()) {
        const auto steps = chain.subspan(played, after - played);
        captured |= process(steps, io, listen, read).tapped;
        played = after;
      }
    };

    for (const auto& stop : stops) {
      through(stop.after);
      send(stop);
    }

    // headphones can reach further than the last connected wire. retire
    // unused histories once so a later connection won't replay old energy.
    if (listen.probe && played < chain.size()) {
      const auto tail = chain.subspan(played);
      const auto heard = std::ranges::find(tail, listen.probe, [](const insert& effect) {
        return effect.controls.spec().id;
      });
      if (heard != tail.end()) {
        through(played + unsigned(heard - tail.begin()) + 1);
      }
    }
    for (auto& effect : chain.subspan(played)) {
      if (effect.switches[io.slot].gain >= 0) {
        effect.reset(io.slot);
      }
    }
    return captured;
  }

private:
  struct row {
    std::array<dsp::sample_block, Channels> storage;
    bool enabled;
    unsigned depth;

    signal channels() noexcept {
      signal result;
      for (unsigned ch = 0; ch < Channels; ++ch) {
        result[ch] = &storage[ch];
      }
      return result;
    }
  };

  static constexpr unsigned dry_row = std::max(limits::chain, limits::bus);
  std::array<row, dry_row + 1> scratch;
  dsp::cutoff_sweeps sweeps;

  template <class Read> struct pass {
    const block& io;
    const monitor& listen;
    Read& read;
    const insert* first;
    row* rows;
    dsp::cutoff_sweeps& sweeps;
    bool tapped{};
    unsigned offset{};

    // A short echo may have to write its next repeat before the end of
    // the current block. Run its inserts on just the available slice.
    struct feedback final : dsp::feedback_path {
      pass& parent;
      std::span<insert> chain;

      row& tap;

      feedback(pass& owner, std::span<insert> stages, row& storage)
          : parent(owner), chain(stages), tap(storage) {}

      void process(dsp::stereo& audio, unsigned start, unsigned frames) noexcept override {
        if constexpr (Channels == 2) {
          auto slice = parent.io;
          slice.frames = frames;
          slice.tap = tap.channels();
          pass nested{
              slice, parent.listen, parent.read, parent.first, parent.rows, parent.sweeps
          };
          nested.offset = parent.offset + start;
          nested.play(chain, {&audio.left, &audio.right});
          if (nested.tapped) {
            for (unsigned i = 0; i < Channels; ++i) {
              std::copy_n(slice.tap[i]->data(), frames, parent.io.tap[i]->data() + start);
            }
            parent.tapped = true;
          }
        }
      }
    };

    void copy(const signal& from, std::span<dsp::sample_block* const> to) noexcept {
      for (unsigned ch = 0; ch < Channels; ++ch) {
        std::copy_n(from[ch]->begin(), io.frames, to[ch]->begin());
      }
    }

    void capture(const signal& audio) noexcept {
      copy(audio, io.tap);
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
        node.reset(io.slot);
        for (auto& child : children) {
          child.reset(io.slot);
        }
        power = {0, true};
      }
      return false;
    }

    unsigned run(
        insert& node,
        const signal& audio,
        std::span<dsp::sample_block* const> input = {},
        dsp::effect_probe probe = {},
        const signal& reference = {},
        dsp::feedback_path* loop = nullptr
    ) noexcept {
      dsp::effect_block block{audio, input, io.frames, listen.measure, probe, io.before_amp};
      block.bpm = io.bpm;
      block.feedback = loop;
      block.sweeps = &sweeps;
      block.sidechain = node.sidechain;
      block.sidechain_offset = offset;
      if (node.driver && !io.taps.empty()) {
        block.driver = std::span(io.taps[*node.driver]).first(io.frames);
      }
      const auto model = read(node.controls);
      const double target = model.values.on();
      const bool converted = dsp::needs_alignment(model.values, !block.driver.empty());
      auto& gain = node.switches[io.slot].gain;
      if (gain < 0) {
        gain = target;
      }
      if (gain == target && gain > 0) {
        if (reference[0]) {
          copy(reference, audio);
        }
        node.processor.process(io.slot, model, io.pitch, io.rate, block);
        return converted;
      }
      const bool bypassed = gain == 0 && target == 0;
      if (bypassed && !probe.outlet && !loop) {
        return converted;
      }

      // a fade needs both signals. a bypassed preview needs only the tap.
      // leave the dry signal in place and process a copy in either case.
      row processed;
      const auto output = processed.channels();
      copy(reference[0] ? reference : audio, output);
      block.audio = output;
      node.processor.process(io.slot, model, io.pitch, io.rate, block);
      if (bypassed) {
        return converted;
      }

      const double step = knf::signal::switch_step(io.rate);
      for (unsigned i = 0; i < io.frames; ++i) {
        gain = std::clamp(target, gain - step, gain + step);
        for (unsigned ch = 0; ch < Channels; ++ch) {
          auto& sample = (*audio[ch])[i];
          sample = float(std::lerp(double(sample), double((*output[ch])[i]), gain));
        }
      }
      return converted;
    }

    unsigned play(std::span<insert> steps, const signal& audio) noexcept {
      unsigned depth = 0;
      while (!steps.empty()) {
        auto [node, paths] = next_stage(steps);
        const auto& spec = node.controls.spec();
        auto* trace = listen.measure ? listen.observed : nullptr;
        if (trace && trace->range().first == spec.id) {
          trace->capture(true, audio, offset, io.frames);
        }

        const bool here = listen.probe == spec.id;
        const bool before = here && listen.outlet == limits::input_tap;
        if (before) {
          capture(audio);
        }
        const bool preview = here && effect_tap(spec.kind(), listen.outlet);
        const bool ring = here && spec.kind() == module_kind::body && listen.outlet &&
                          listen.outlet <= dsp::resonator_state::last_outlet;
        if (ring) {
          // a bypassed resonator has no individual rings to hear.
          for (auto* channel : io.tap) {
            std::fill_n(channel->begin(), io.frames, 0.f);
          }
        }
        dsp::effect_probe probe;
        if (preview || ring) {
          probe = {listen.outlet, io.tap};
          tapped = true;
        }
        if (active(node, paths, preview)) {
          if (paths.empty()) {
            depth += run(node, audio, {}, probe);
          } else if (has_feedback_path(spec.kind())) {
            feedback loop(*this, paths, rows[&node - first]);
            run(node, audio, {}, probe, {}, &loop);
          } else {
            depth = mix(node, paths, audio, depth, probe.outlet);
          }
        }
        if (trace && trace->range().last == spec.id) {
          trace->capture(false, audio, offset, io.frames);
        }
        if (here && !before && !probe.outlet) {
          capture(audio);
        }
      }
      return depth;
    }

    unsigned mix(
        insert& node,
        std::span<insert> paths,
        const signal& audio,
        unsigned depth,
        unsigned outlet
    ) noexcept {
      const bool grouped = node.controls.spec().kind() == module_kind::groups;
      const unsigned start = grouped ? depth : 0;
      unsigned longest = start;
      unsigned index = node.input_offset;

      // Borrow the two join buffers until the inputs have been distributed.
      // A nested branch is then free to reuse the dry row.
      const auto wet = rows[&node - first].channels();
      const auto second = rows[dry_row].channels();
      const bool divided =
          !grouped &&
          node.processor.split(io.slot).render(
              read(node.controls).values, io.pitch, io.rate, io.frames, audio, wet, second
          );
      if (outlet) {
        capture(divided ? (outlet == 1 ? wet : second) : audio);
      }
      for (auto lanes = paths; !lanes.empty();) {
        auto [lane, effects] = next_stage(lanes);
        ++index;
        auto& result = rows[&lane - first];
        result.enabled = active(lane, effects);
        if (!result.enabled) {
          continue;
        }
        if (divided) {
          const auto side = unsigned(read(lane.controls).values.input());
          lane.processor.branch(io.slot).select(
              side, io.rate, io.frames, result.channels(), audio, wet, second
          );
        } else {
          copy(grouped ? io.inputs[index] : audio, result.channels());
        }
      }

      // render each branch at its own phase before deciding what the join needs.
      for (auto lanes = paths; !lanes.empty();) {
        auto [lane, effects] = next_stage(lanes);
        auto& result = rows[&lane - first];
        if (!result.enabled) {
          continue;
        }
        if (listen.probe == lane.controls.spec().id && listen.outlet == limits::input_tap) {
          capture(result.channels());
        }
        result.depth = play(effects, result.channels());
        const auto& fader = read(lane.controls).values;
        lane.processor.branch(io.slot).place(fader, io.rate, io.frames, result.channels());
        if (fader.on() && fader.level() > 0) {
          longest = std::max(longest, result.depth);
        }
      }

      const auto& settings = read(node.controls).values;
      const unsigned extra = settings.mix() > 0 ? longest - start : 0;
      const unsigned output_depth = settings.on() ? depth + extra : depth;

      signal aligned{};
      if (!node.alignment.empty()) {
        aligned = rows[dry_row].channels();
        copy(audio, aligned);
        node.alignment.apply(io.slot, extra, aligned, io.frames, io.rate);
      }
      const auto& dry = aligned[0] ? aligned : audio;

      if (grouped) {
        copy(node.additive ? dry : io.inputs[0], wet);
        node.direct.apply(io.slot, longest - start, wet, io.frames, io.rate);
      } else {
        for (auto* channel : wet) {
          std::fill_n(channel->begin(), io.frames, 0.f);
        }
      }

      // align before the return fader so the tap hears the same branch.
      while (!paths.empty()) {
        auto& lane = next_stage(paths).node;
        auto& result = rows[&lane - first];
        if (!result.enabled) {
          continue;
        }

        const auto output = result.channels();
        const auto add = longest > result.depth ? longest - result.depth : 0;
        lane.alignment.apply(io.slot, add, output, io.frames, io.rate);
        if (listen.probe == lane.controls.spec().id && listen.outlet != limits::input_tap) {
          capture(output);
        }
        run(lane, wet, output);
      }
      run(node, audio, wet, {}, aligned);
      return output_depth;
    }
  };
};

} // namespace knf::player
