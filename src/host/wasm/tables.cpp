#include "host/wasm/tables.hpp"
#include "host/wasm/export.hpp"
#include "host/wasm/memory.hpp"
#include "knf/patch/table/plan.hpp"
#include "knf/patch/table/spectrum.hpp"

#include <algorithm>
#include <cstring>
#include <optional>

namespace knf {
namespace {

// both ends run the same module. this temporary stream contains no addresses
// or process-local objects. it is never a preset or a document format.
struct tile {
  double x, y;
  unsigned count, samples, blend, index;
  unsigned reuse, highest, terms;
  float scale;
  unsigned space;
  float group_scale;
  table_group group;
};

constexpr unsigned keep_edge = ~0u;
constexpr unsigned target = 512 * 1024;
constexpr unsigned frame_overhead = 256;

struct storage {
  unsigned wave, edge;
};

storage estimate(unsigned samples, unsigned stride) noexcept {
  using residual = wavetable::residual;
  const auto wave = (samples + stride) * sizeof(float);
  const auto edge = stride * (residual::keep * sizeof(float) +
                              (residual::terms - residual::keep) * sizeof(std::int16_t));
  return {unsigned(wave), unsigned(edge)};
}

using bytes = std::vector<std::byte>;
using input = std::span<const std::byte>;

template <class T> void append(bytes& out, const T& item) {
  auto raw = std::as_bytes(std::span(&item, 1));
  out.insert(out.end(), raw.begin(), raw.end());
}

template <class T> void append(bytes& out, const std::vector<T>& items) {
  auto raw = std::as_bytes(std::span(items));
  out.insert(out.end(), raw.begin(), raw.end());
}

template <class T> bool take(input& in, std::vector<T>& values, unsigned count) {
  const auto size = count * sizeof(T);
  if (size > in.size()) {
    return false;
  }
  values.resize(count);
  if (size) {
    std::memcpy(values.data(), in.data(), size);
    in = in.subspan(size);
  }
  return true;
}

bool valid(const tile& h) noexcept {
  return h.count && h.count <= limits::table_frames && wavetable::accepts(h.samples) &&
         h.group.valid(h.samples) && h.blend < std::size(catalog::table_modes) &&
         h.index < h.count && h.highest < h.samples / 2 && h.x >= 0 && h.x <= 1 && h.y >= 0 &&
         h.y <= 1;
}

} // namespace

// each wasm instance uses only one end of this stream. the producer keeps
// source cycles for planning the next edit. the receiver keeps rendered
// handles for the same indices, independently of the playing graph.
class wavetable::stream {
public:
  class sender {
    std::vector<table::step> plan;
    std::vector<point> originals;
    mode blend{};
    layout planes;
    unsigned next{}, samples{}, space{};

    void send(unsigned i) {
      const auto& step = plan[i];
      const auto& point = *step.input;
      tile h{
          point.at,
          step.row,
          unsigned(plan.size()),
          samples,
          unsigned(blend),
          i,
          step.reuse,
          0,
          0,
          0,
          i ? 0 : space,
          0,
          planes.group
      };

      std::optional<frame> wave;
      if (!step.reuse) {
        wave.emplace(point.samples, blend == mode::aligned, planes);
        h.highest = wave->highest;
      }
      std::shared_ptr<const residual> arc;
      if (step.incoming == table::edge::reuse) {
        h.terms = keep_edge;
      } else if (step.incoming == table::edge::build) {
        arc = table::make_curve(originals[i - 1].samples, point.samples, planes);
        if (arc) {
          h.terms = unsigned((arc->data.size() + arc->tail.size()) / arc->stride);
          h.scale = arc->scale;
          h.group_scale = arc->group_scale;
        }
      }

      append(output, h);
      if (wave) {
        append(output, wave->original);
        append(output, wave->data);
      }
      if (arc) {
        append(output, arc->data);
        append(output, arc->tail);
      }
    }

  public:
    bytes output;

    bool begin(
        const double* at, unsigned count, unsigned n, unsigned method, table_group group
    ) {
      host::table_source source;
      if (!source.read(at, count, n, method)) {
        return false;
      }

      table::inventory old;
      old.mode = blend;
      old.group = planes.group;
      old.frames.reserve(plan.size());
      for (unsigned i = 0; i < plan.size(); ++i) {
        old.frames.push_back({&originals[i].samples, !i || plan[i].row != plan[i - 1].row});
      }

      auto changes = table::plan(source.rows, mode(method), old, group);
      if (changes.size() != count) {
        return false;
      }
      planes = layout(n, group);
      blend = mode(method);
      originals = std::move(source.points);
      plan = std::move(changes);
      next = 0;
      samples = n;

      const auto cost = estimate(samples, planes.stride);
      space = count * frame_overhead;
      for (const auto& item : plan) {
        if (!item.reuse) {
          space += cost.wave;
        }
        if (item.incoming == table::edge::build) {
          space += cost.edge;
        }
      }
      return true;
    }

    unsigned pack() {
      output.clear();
      if (next >= plan.size()) {
        return 0;
      }
      while (next < plan.size() && output.size() < target) {
        send(next++);
      }
      return next == plan.size() ? 2 : 1;
    }
  };

  class receiver {
    drawing_data previous;
    std::optional<wavetable> transfer;
    unsigned total{}, samples{};

    const wavetable* prior() const noexcept {
      const auto* p = std::get_if<drawing_ptr<wavetable>>(&previous);
      return p ? p->get() : nullptr;
    }

    bool receive(input& in, const tile& h) {
      if (!valid(h)) {
        return false;
      }
      if (!h.index) {
        transfer = wavetable(mode(h.blend));
        samples = h.samples;
        total = h.count;
        transfer->planes = layout(samples, h.group);
        transfer->frames.reserve(total);
        const auto cost = estimate(samples, transfer->planes.stride);
        if (h.space > total * (frame_overhead + cost.wave + cost.edge)) {
          return false;
        }
        host::reserve_pages(h.space);
      }
      if (!transfer || h.count != total || h.samples != samples ||
          h.blend != unsigned(transfer->kind) || h.group != transfer->planes.group ||
          h.index != transfer->size()) {
        return false;
      }

      auto& dest = *transfer;
      auto& rows = dest.paths;
      auto& keys = dest.frames;
      if (rows.empty() || h.y > rows.back().at) {
        if (h.terms) {
          return false;
        }
        rows.push_back({h.y, h.index, h.index});
      } else if (h.y != rows.back().at || h.x <= keys.back().at) {
        return false;
      }
      ++rows.back().end;

      const auto stride = dest.planes.stride;
      const auto* old = prior();
      auto& k = keys.emplace_back(key{h.x, {}, {}});
      if (h.reuse) {
        if (!old || h.reuse > old->size() || old->bands().size() != dest.bands().size() ||
            old->planes.group != dest.planes.group ||
            (old->kind == mode::aligned) != (dest.kind == mode::aligned)) {
          return false;
        }
        k.wave = old->frames[h.reuse - 1].wave;
      } else {
        auto wave = std::make_shared<frame>();
        wave->highest = h.highest;
        if (!take(in, wave->original, samples) || !take(in, wave->data, stride)) {
          return false;
        }
        k.wave = std::move(wave);
      }
      dest.highest = std::max(dest.highest, k.wave->highest);
      if (!h.terms) {
        return true;
      }

      auto& edge = keys[h.index - 1];
      if (h.terms == keep_edge) {
        if (h.reuse <= 1 || old->kind != mode::spectral || dest.kind != mode::spectral ||
            old->frames[h.reuse - 2].wave != edge.wave) {
          return false;
        }
        edge.correction = old->frames[h.reuse - 2].correction;
        return true;
      }
      if (h.terms > residual::terms || dest.kind != mode::spectral) {
        return false;
      }
      auto arc = std::make_shared<residual>();
      arc->stride = stride;
      arc->scale = h.scale;
      arc->group_scale = h.group_scale;
      const auto full = std::min(residual::keep, h.terms);
      if (!take(in, arc->data, full * stride) ||
          !take(in, arc->tail, (h.terms - full) * stride)) {
        return false;
      }
      edge.correction = std::move(arc);
      return true;
    }

  public:
    unsigned unpack(input in) {
      while (!in.empty()) {
        if (in.size() < sizeof(tile)) {
          return 0;
        }
        tile h;
        std::memcpy(&h, in.data(), sizeof(h));
        in = in.subspan(sizeof(h));
        if (!receive(in, h)) {
          return 0;
        }
      }
      if (!transfer) {
        return 0;
      }
      if (transfer->size() < total) {
        return 1;
      }
      previous = make_drawing(std::move(*transfer));
      transfer.reset();
      return 2;
    }

    drawing_data result() const {
      return previous;
    }
  };
};

namespace host {
namespace {
wavetable::stream::sender outgoing;
wavetable::stream::receiver incoming;
} // namespace

bool table_source::read(const double* knots, unsigned count, unsigned length, unsigned blend) {
  if (!count || count > limits::table_frames || !wavetable::accepts(length) ||
      blend >= std::size(catalog::table_modes)) {
    return false;
  }
  points.resize(count);
  const auto* raw = reinterpret_cast<const std::byte*>(knots + count * 2);
  for (unsigned i = 0; i < count; ++i) {
    const auto y = knots[2 * i];
    auto& point = points[i];
    point.at = knots[2 * i + 1];
    point.samples.resize(length);
    std::memcpy(point.samples.data(), raw + i * length * sizeof(float), length * sizeof(float));

    if (rows.empty() || y != rows.back().at) {
      rows.push_back({y, std::span(points).subspan(i, 1)});
    } else {
      auto& row = rows.back().points;
      row = {row.data(), row.size() + 1};
    }
  }
  return true;
}

drawing_data prepared_table() {
  return incoming.result();
}

bool start_table(
    const double* at, unsigned count, unsigned n, unsigned blend, unsigned first, unsigned last
) KNF_EXPORT(start_table) {
  return outgoing.begin(at, count, n, blend, {first, last});
}

unsigned pack_table() KNF_EXPORT(pack_table) {
  return outgoing.pack();
}

const std::byte* table_packet() KNF_EXPORT(table_packet) {
  return outgoing.output.data();
}

unsigned table_packet_size() KNF_EXPORT(table_packet_size) {
  return unsigned(outgoing.output.size());
}

unsigned unpack_table(const std::byte* packet, unsigned size) KNF_EXPORT(unpack_table) {
  return incoming.unpack({packet, size});
}

} // namespace host
} // namespace knf
