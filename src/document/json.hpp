#pragma once

#include "document/document.hpp"

#include <yyjson.h>

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <initializer_list>
#include <utility>

namespace knf::document::detail {
using value = yyjson_val*;
using text = std::string_view;

inline std::string encode(value item) {
  std::size_t length{};
  std::unique_ptr<char, decltype(&std::free)> out(
      yyjson_val_write(item, YYJSON_WRITE_NOFLAG, &length), &std::free
  );
  return out && length <= limits::file_bytes ? std::string(out.get(), length) : std::string{};
}

class json {
  std::unique_ptr<yyjson_doc, decltype(&yyjson_doc_free)> tree;

public:
  explicit json(text data)
      : tree(
            data.empty() || data.size() > limits::file_bytes
                ? nullptr
                : yyjson_read(data.data(), data.size(), YYJSON_READ_NOFLAG),
            &yyjson_doc_free
        ) {}

  value root() const {
    return yyjson_doc_get_root(tree.get());
  }
};

inline value get(value obj, text key) {
  return yyjson_obj_getn(obj, key.data(), key.size());
}

inline text string(value item) {
  return yyjson_is_str(item) ? text(yyjson_get_str(item), yyjson_get_len(item)) : text{};
}

// build once at the final size. growing a string can pull stdio into the worklet.
inline std::string join(std::initializer_list<text> pieces) {
  std::size_t length{};
  for (auto s : pieces) {
    length += s.size();
  }

  std::string result(length, 0);
  auto cursor = result.begin();
  for (auto s : pieces) {
    cursor = std::copy(s.begin(), s.end(), cursor);
  }
  return result;
}

inline bool named(value item) {
  if (!yyjson_is_str(item)) {
    return false;
  }
  // editor selections use UTF-16 offsets. count surrogate pairs consistently.
  unsigned size = 0;
  for (unsigned char c : string(item)) {
    if ((c & 0xc0) != 0x80) {
      size += c >= 0xf0 ? 2 : 1;
    }
    if (size > limits::name) {
      return false;
    }
  }
  return true;
}

// keep the first diagnostic, even if the enclosing structure is incomplete.
struct reader {
  const char* error{};

  bool check(bool ok, const char* reason) {
    if (!ok && !error) {
      error = reason;
    }
    return !error;
  }

  double number(value v, const char* reason) {
    const auto n = yyjson_get_num(v);
    return check(yyjson_is_num(v) && std::isfinite(n), reason) ? n : 0;
  }

  unsigned integer(value v, unsigned maximum, const char* reason) {
    const auto n = number(v, reason);
    return check(n >= 0 && n <= maximum && std::trunc(n) == n, reason) ? unsigned(n) : 0;
  }

  void list(value array, unsigned limit, const char* reason, auto visit) {
    if (!check(yyjson_is_arr(array) && yyjson_arr_size(array) <= limit, reason)) {
      return;
    }
    auto iter = yyjson_arr_iter_with(array);
    while (auto item = yyjson_arr_iter_next(&iter)) {
      visit(item);
      if (error) {
        break;
      }
    }
  }

  void fields(value object, const char* reason, auto visit) {
    if (!check(yyjson_is_obj(object), reason)) {
      return;
    }
    auto iter = yyjson_obj_iter_with(object);
    while (auto key = yyjson_obj_iter_next(&iter)) {
      visit(string(key), yyjson_obj_iter_get_val(key));
      if (error) {
        break;
      }
    }
  }
};

} // namespace knf::document::detail
