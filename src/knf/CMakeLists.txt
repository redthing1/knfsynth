add_library(knf STATIC
  math/fft.cpp
  math/spectrum.cpp
  patch/material.cpp
  patch/module.cpp
  patch/table/capture.cpp
  patch/table/interpolation.cpp
  patch/table/plan.cpp
  patch/table/reconstruction.cpp
  patch/table/spectrum.cpp
  patch/wavetable.cpp
  dsp/contour.cpp
  dsp/peak.cpp
  dsp/signal.cpp
  dsp/effects/chorus.cpp
  dsp/effects/comb.cpp
  dsp/effects/diffuser.cpp
  dsp/effects/trails.cpp
  dsp/effects/compressor.cpp
  dsp/effects/convolver.cpp
  dsp/effects/delay.cpp
  dsp/effects/divider.cpp
  dsp/effects/harmonic_split.cpp
  dsp/effects/drive.cpp
  dsp/effects/eq.cpp
  dsp/effects/imprint.cpp
  dsp/effects/edge.cpp
  dsp/effects/effect.cpp
  dsp/effects/filter.cpp
  dsp/effects/junction.cpp
  dsp/effects/ladder.cpp
  dsp/effects/lift.cpp
  dsp/effects/mesh.cpp
  dsp/effects/phaser.cpp
  dsp/effects/phase_match.cpp
  dsp/effects/rise.cpp
  dsp/effects/svf.cpp
  dsp/effects/sweep.cpp
  dsp/effects/transistor.cpp
  dsp/effects/cascade.cpp
  dsp/effects/diode.cpp
  dsp/effects/modal_touch.cpp
  dsp/effects/resonator.cpp
  dsp/effects/snare.cpp
  dsp/effects/string.cpp
  dsp/effects/room.cpp
  dsp/effects/shifter.cpp
  dsp/effects/pitch_shift.cpp
  dsp/sources/input.cpp
  dsp/sources/source.cpp
  dsp/sources/board.cpp
  dsp/sources/bow.cpp
  dsp/sources/source_peak.cpp
  dsp/sources/table_edit.cpp
  dsp/sources/table_reader.cpp
  dsp/sources/harmonics.cpp
  dsp/sources/operator.cpp
  dsp/sources/oscillator.cpp
  dsp/sources/pulse.cpp
  dsp/sources/sync.cpp
  dsp/sources/sync_kernel.cpp
  dsp/sources/trajectory.cpp
  dsp/sources/unison.cpp
  dsp/sources/wander.cpp
  dsp/sources/wrap.cpp
  dsp/sources/contact.cpp
  dsp/sources/dust.cpp
  dsp/sources/noise.cpp
  dsp/sources/field.cpp
  dsp/sources/playback.cpp
  dsp/sources/receive.cpp
  dsp/sources/sample.cpp
  dsp/sources/orbit.cpp
  dsp/sources/partials.cpp
  player/changes.cpp
  player/follower.cpp
  player/inspect.cpp
  player/gates.cpp
  player/insert_history.cpp
  player/instrument.cpp
  player/keyboard.cpp
  player/listen_band.cpp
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
  # the host and the player instantiate the same kernels. the linker can
  # keep either copy, so use the same vector instructions in both.
  target_compile_options(knf PUBLIC -msimd128)
endif()
