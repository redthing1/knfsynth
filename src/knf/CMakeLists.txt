add_library(knf STATIC
  math/fft.cpp
  patch/material.cpp
  patch/module.cpp
  patch/table/interpolation.cpp
  patch/table/plan.cpp
  patch/table/reconstruction.cpp
  patch/table/spectrum.cpp
  patch/wavetable.cpp
  dsp/contour.cpp
  dsp/signal.cpp
  dsp/effects/chorus.cpp
  dsp/effects/compressor.cpp
  dsp/effects/delay.cpp
  dsp/effects/drive.cpp
  dsp/effects/eq.cpp
  dsp/effects/edge.cpp
  dsp/effects/effect.cpp
  dsp/effects/filter.cpp
  dsp/effects/ladder.cpp
  dsp/effects/lift.cpp
  dsp/effects/phase_match.cpp
  dsp/effects/rise.cpp
  dsp/effects/sweep.cpp
  dsp/effects/transistor.cpp
  dsp/effects/diode.cpp
  dsp/effects/resonator.cpp
  dsp/effects/string.cpp
  dsp/effects/room.cpp
  dsp/effects/shifter.cpp
  dsp/effects/pitch_shift.cpp
  dsp/sources/source.cpp
  dsp/sources/source_peak.cpp
  dsp/sources/table_edit.cpp
  dsp/sources/table_reader.cpp
  dsp/sources/harmonics.cpp
  dsp/sources/oscillator.cpp
  dsp/sources/sync.cpp
  dsp/sources/sync_kernel.cpp
  dsp/sources/trajectory.cpp
  dsp/sources/unison.cpp
  dsp/sources/contact.cpp
  dsp/sources/noise.cpp
  dsp/sources/field.cpp
  dsp/sources/playback.cpp
  dsp/sources/sample.cpp
  dsp/sources/partials.cpp
  player/changes.cpp
  player/follower.cpp
  player/inspect.cpp
  player/gates.cpp
  player/instrument.cpp
  player/keyboard.cpp
  player/mixer.cpp
  player/motion.cpp
  player/inputs.cpp
  player/render.cpp
  player/rules.cpp
  player/modulation.cpp
  player/program.cpp
  player/path.cpp
  player/repeat.cpp
  player/timeline.cpp
  player/voices.cpp
  player/wiring.cpp
)
target_include_directories(knf PUBLIC "${PROJECT_SOURCE_DIR}/src" "${KNF_GENERATED}")
target_compile_features(knf PUBLIC cxx_std_20)
target_precompile_headers(knf PRIVATE <algorithm> <array> <cmath> <memory> <span> <variant> <vector>)
knf_warnings(knf)

if(TARGET knf_catalog)
  add_dependencies(knf knf_catalog)
endif()

if(CMAKE_SYSTEM_NAME STREQUAL "WASI")
  # independent samples and resonator modes can use simd without reassociating sums.
  # The scalar precompiled header has a different set of target features.
  set_source_files_properties(
    math/fft.cpp
    patch/wavetable.cpp
    patch/table/interpolation.cpp
    patch/table/plan.cpp
    patch/table/reconstruction.cpp
    patch/table/spectrum.cpp
    dsp/sources/harmonics.cpp
    dsp/sources/oscillator.cpp
    dsp/sources/sync.cpp
    dsp/sources/sync_kernel.cpp
    dsp/sources/trajectory.cpp
    dsp/sources/unison.cpp
    dsp/effects/resonator.cpp
    dsp/effects/transistor.cpp
    dsp/effects/diode.cpp
    PROPERTIES COMPILE_OPTIONS -msimd128 SKIP_PRECOMPILE_HEADERS ON)
endif()
