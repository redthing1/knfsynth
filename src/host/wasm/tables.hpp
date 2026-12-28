#pragma once

#include "knf/patch/material.hpp"

namespace knf::host {

struct table_source {
  std::vector<wavetable::point> points;
  std::vector<wavetable::row> rows;
  bool read(const double* knots, unsigned count, unsigned length, unsigned blend);
};

drawing_data prepared_table();

} // namespace knf::host
