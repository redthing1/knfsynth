#include "host/editor/connection.hpp"
#include <yyjson.h>

#include <cstdlib>
#include <memory>

namespace knf::host::editor {
std::string connection::display(double rate) {
  if (!attached) {
    return {};
  }
  take.watch(visible ? unsigned(rate + .5) : 0);
  std::unique_ptr<yyjson_mut_doc, decltype(&yyjson_mut_doc_free)> tree(
      yyjson_mut_doc_new(nullptr), yyjson_mut_doc_free
  );
  auto* doc = tree.get();
  auto* out = yyjson_mut_obj(doc);
  yyjson_mut_doc_set_root(doc, out);
  yyjson_mut_obj_add_real(doc, out, "rate", rate);

  if (clear_preview && visible) {
    // the editor keeps its history across a hide/show. discard the last
    // meter frame so it cannot light keys which have just been released.
    yyjson_mut_obj_add_bool(doc, out, "clearPreview", true);
    clear_preview = false;
    if (meters.read()) {
      meters.release();
    }
  }
  const auto& sound = project.current();
  const auto stamp = sound.identity();
  std::string bytes;
  if (opened != stamp.preset) {
    take.cancel();
    bytes = sound.save();
    if (bytes.empty()) {
      return {};
    }

    // a fresh page has no previous document. on later host loads, wait for
    // the editor to acknowledge the replacement after its old commands.
    if (opened) {
      yyjson_mut_obj_add_uint(doc, out, "replacement", stamp.preset);
    } else {
      opened = stamp.preset;
    }
    saved = wave_sources::opened(bytes);
    draft = {};
    if (!saved.cycles().empty()) {
      yyjson_mut_obj_add_uint(doc, out, "waveCount", saved.cycles().size());
    }
    revision = 0;
    yyjson_mut_obj_add_bool(doc, out, "switchable", project.switchable());
    yyjson_mut_obj_add_val(doc, out, "file", yyjson_mut_rawn(doc, bytes.data(), bytes.size()));
    if (meters.read()) {
      meters.release();
    }
  } else if (auto view = meters.read()) {
    auto add = [&](const char* name, std::span<const double> values) {
      if (!values.empty()) {
        yyjson_mut_obj_add_val(
            doc, out, name, yyjson_mut_arr_with_double(doc, values.data(), values.size())
        );
      }
    };
    yyjson_mut_obj_add_uint(doc, out, "revision", revision);
    add("status", view->status);
    add("strikes", view->strikes);
    if (!view->signals.empty()) {
      if (!analyzer) {
        analyzer = std::make_unique<spectrum>();
      }
      const auto levels = analyzer->measure(view->signals, rate);
      auto* plot = yyjson_mut_obj_add_obj(doc, out, "spectrum");
      yyjson_mut_obj_add_uint(doc, plot, "first", view->observed.first);
      yyjson_mut_obj_add_uint(doc, plot, "last", view->observed.last);
      auto trace = [=](const char* key, const spectrum::trace& data) {
        yyjson_mut_obj_add_val(
            doc, plot, key, yyjson_mut_arr_with_float(doc, data.data(), data.size())
        );
      };
      trace("input", levels.input);
      trace("output", levels.output);
      trace("inputHz", levels.input_hz);
      trace("outputHz", levels.output_hz);
    }
    if (view->status[5] || view->status[6] > .0001) {
      yyjson_mut_obj_add_val(
          doc,
          out,
          "scope",
          yyjson_mut_arr_with_float(doc, view->scope.data(), view->scope.size())
      );
    }
    meters.release();
  }

  if (auto clip = take.read(); clip.id) {
    auto* capture = yyjson_mut_obj_add_obj(doc, out, "capture");
    yyjson_mut_obj_add_uint(doc, capture, "id", clip.id);
    yyjson_mut_obj_add_bool(doc, capture, "done", clip.done);
    yyjson_mut_obj_add_val(
        doc,
        capture,
        "samples",
        yyjson_mut_arr_with_float(doc, clip.frames.data(), clip.frames.size())
    );
  }

  auto* params = yyjson_mut_obj_add_arr(doc, out, "values");
  for (const auto& p : sound.parameters) {
    if (!p.node) {
      continue;
    }
    auto* item = yyjson_mut_arr_add_arr(doc, params);
    yyjson_mut_arr_add_uint(doc, item, p.node);
    yyjson_mut_arr_add_strn(doc, item, p.field->key.data(), p.field->key.size());
    yyjson_mut_arr_add_real(doc, item, p.read());
  }

  size_t length{};
  std::unique_ptr<char, decltype(&std::free)> result(
      yyjson_mut_write(doc, YYJSON_WRITE_NOFLAG, &length), &std::free
  );
  return result ? std::string(result.get(), length) : std::string{};
}
} // namespace knf::host::editor
