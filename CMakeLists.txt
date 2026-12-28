cmake_minimum_required(VERSION 3.20)
project(knf VERSION 0.1.0 LANGUAGES C CXX)
set(KNF_IDENTIFIER "org.knfsynth")
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)
set(CMAKE_RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/bin")
set(CMAKE_ARCHIVE_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/lib")

if(NOT CMAKE_SYSTEM_NAME STREQUAL "WASI")
  option(KNF_BUILD_STANDALONE "Build the KNF desktop application" OFF)
  option(KNF_BUILD_CLAP "Build the KNF Voice and KNF Drum plug-ins" OFF)
  if(KNF_BUILD_CLAP)
    option(KNF_BUILD_EDITOR "Embed the shared editor in the plug-in" ${APPLE})
    set(CMAKE_POSITION_INDEPENDENT_CODE ON)
    set(CMAKE_CXX_VISIBILITY_PRESET hidden)
    set(CMAKE_C_VISIBILITY_PRESET hidden)
    set(CMAKE_VISIBILITY_INLINES_HIDDEN ON)
    include(cmake/clap.cmake)
  endif()
  if(APPLE AND (KNF_BUILD_STANDALONE OR (KNF_BUILD_CLAP AND KNF_BUILD_EDITOR)))
    enable_language(OBJCXX)
  endif()
endif()

option(KNF_WEB_TOOLS "Enable packaging and JS integration tests" OFF)
if(KNF_WEB_TOOLS OR CMAKE_SYSTEM_NAME STREQUAL "WASI")
  find_program(NODE_EXECUTABLE node REQUIRED)
  include(cmake/esbuild.cmake)
  add_custom_target(knf-assets
    COMMAND "${NODE_EXECUTABLE}" tools/catalog.cjs
    COMMAND "${NODE_EXECUTABLE}" tools/library.cjs
    COMMAND "${NODE_EXECUTABLE}" tools/bundle.cjs "${esbuild_SOURCE_DIR}"
    WORKING_DIRECTORY "${PROJECT_SOURCE_DIR}"
    VERBATIM)
endif()

add_library(knf STATIC
  src/knf/patch/material.cpp
  src/knf/patch/module.cpp
  src/knf/patch/table/interpolation.cpp
  src/knf/patch/table/plan.cpp
  src/knf/patch/table/reconstruction.cpp
  src/knf/patch/table/spectrum.cpp
  src/knf/patch/wavetable.cpp
  src/knf/dsp/contour.cpp
  src/knf/dsp/signal.cpp
  src/knf/dsp/effects/chorus.cpp
  src/knf/dsp/effects/delay.cpp
  src/knf/dsp/effects/edge.cpp
  src/knf/dsp/effects/effect.cpp
  src/knf/dsp/effects/filter.cpp
  src/knf/dsp/effects/sweep.cpp
  src/knf/dsp/effects/transistor.cpp
  src/knf/dsp/effects/resonator.cpp
  src/knf/dsp/effects/string.cpp
  src/knf/dsp/effects/room.cpp
  src/knf/dsp/sources/source.cpp
  src/knf/dsp/sources/table_edit.cpp
  src/knf/dsp/sources/oscillator.cpp
  src/knf/dsp/sources/sync.cpp
  src/knf/dsp/sources/sync_kernel.cpp
  src/knf/dsp/sources/unison.cpp
  src/knf/dsp/sources/contact.cpp
  src/knf/dsp/sources/noise.cpp
  src/knf/dsp/sources/playback.cpp
  src/knf/dsp/sources/partials.cpp
  src/knf/player/changes.cpp
  src/knf/player/inspect.cpp
  src/knf/player/gates.cpp
  src/knf/player/instrument.cpp
  src/knf/player/keyboard.cpp
  src/knf/player/mixer.cpp
  src/knf/player/motion.cpp
  src/knf/player/inputs.cpp
  src/knf/player/render.cpp
  src/knf/player/rules.cpp
  src/knf/player/modulation.cpp
  src/knf/player/program.cpp
  src/knf/player/path.cpp
  src/knf/player/repeat.cpp
  src/knf/player/timeline.cpp
  src/knf/player/voices.cpp
  src/knf/player/wiring.cpp
)
target_include_directories(knf PUBLIC src generated)
target_compile_features(knf PUBLIC cxx_std_20)
function(knf_warnings target)
  if(MSVC)
    target_compile_options(${target} PRIVATE /W4 /permissive- /fp:precise /utf-8)
  else()
    target_compile_options(${target} PRIVATE -Wall -Wextra -Wpedantic -ffp-contract=off)
  endif()
endfunction()
knf_warnings(knf)

include(cmake/yyjson.cmake)

add_library(knf_document STATIC
  src/document/batch.cpp
  src/document/document.cpp
  src/document/drawing.cpp
  src/document/modules.cpp
  src/document/patch.cpp
  src/document/recordings.cpp
  src/document/table.cpp
  src/document/update.cpp
)
target_link_libraries(knf_document PUBLIC knf PRIVATE knf_json)
knf_warnings(knf_document)

if(CMAKE_SYSTEM_NAME STREQUAL "WASI")
  # independent samples and resonator modes can use simd without reassociating sums.
  set_property(SOURCE
    src/knf/patch/wavetable.cpp
    src/knf/patch/table/interpolation.cpp
    src/knf/patch/table/plan.cpp
    src/knf/patch/table/reconstruction.cpp
    src/knf/patch/table/spectrum.cpp
    src/knf/dsp/sources/oscillator.cpp
    src/knf/dsp/sources/sync.cpp
    src/knf/dsp/sources/sync_kernel.cpp
    src/knf/dsp/sources/unison.cpp
    src/knf/dsp/effects/resonator.cpp
    src/knf/dsp/effects/transistor.cpp
    APPEND PROPERTY COMPILE_OPTIONS -msimd128)

  add_executable(knf_web
    src/host/wasm/documents.cpp
    src/host/monitor.cpp
    src/host/wasm/entry.cpp
    src/host/wasm/memory.cpp
    src/host/wasm/tables.cpp
    src/host/wasm/keyboard.cpp
    src/host/wasm/plots.cpp
    src/host/wasm/waveform.cpp
  )
  target_link_libraries(knf_web PRIVATE knf_document)
  knf_warnings(knf_web)
  set_target_properties(knf_web PROPERTIES SUFFIX ".wasm")
  target_link_options(knf_web PRIVATE -mexec-model=reactor -Wl,--strip-all -Wl,-z,stack-size=262144)
  foreach(target knf knf_document knf_web)
    # an audio worklet has no stderr. libc++ can report fatal errors as wasm traps.
    target_compile_options(${target} PRIVATE -fno-exceptions -fno-rtti
      "-D_LIBCPP_VERBOSE_ABORT(...)=__builtin_trap()")
  endforeach()
  add_dependencies(knf knf-assets)
  add_custom_target(knf-package
    COMMAND "${NODE_EXECUTABLE}" "${CMAKE_CURRENT_SOURCE_DIR}/tools/wasm.cjs" "$<TARGET_FILE:knf_web>"
    DEPENDS knf_web
    VERBATIM)
else()
  add_library(knf_native STATIC
    src/host/monitor.cpp
    src/host/editor/commands.cpp
    src/host/editor/connection.cpp
    src/host/editor/display.cpp
    src/host/editor/feedback.cpp
    src/host/native/performance.cpp
    src/host/native/session.cpp
    src/host/native/sound.cpp
    src/host/native/waves.cpp
  )
  target_link_libraries(knf_native PUBLIC knf_document PRIVATE knf_json)
  knf_warnings(knf_native)

  # recent compilers embed the original data directly, even in C++20 mode.
  include(CheckCXXSourceCompiles)
  check_cxx_source_compiles([=[
    static constexpr unsigned char bytes[]{
    #embed __FILE__
    };
    int main() { return bytes[0]; }
  ]=] KNF_HAS_EMBED)

  function(knf_embed target name path)
    set(input "${PROJECT_SOURCE_DIR}/${path}")
    set(output "${CMAKE_CURRENT_BINARY_DIR}/embedded/${name}.inc")
    set(script "${PROJECT_SOURCE_DIR}/cmake/embed.cmake")
    add_custom_command(OUTPUT "${output}"
      COMMAND "${CMAKE_COMMAND}" "-Dinput=${input}" "-Doutput=${output}"
              "-Ddirect=${KNF_HAS_EMBED}" -P "${script}"
      DEPENDS "${input}" "${script}"
      VERBATIM)
    target_sources(${target} PRIVATE "${output}")
    if(KNF_HAS_EMBED)
      # suppress extension diagnostics for the generated #embed directive.
      target_include_directories(${target} SYSTEM PRIVATE "${CMAKE_CURRENT_BINARY_DIR}")
    else()
      target_include_directories(${target} PRIVATE "${CMAKE_CURRENT_BINARY_DIR}")
    endif()
  endfunction()

  add_library(knf_library STATIC EXCLUDE_FROM_ALL src/host/native/library.cpp)
  target_link_libraries(knf_library PUBLIC knf_native)
  knf_embed(knf_library library web/generated/library.js)
  knf_warnings(knf_library)

  add_library(knf_playback STATIC EXCLUDE_FROM_ALL
    src/host/standalone/midi_queue.cpp
    src/host/standalone/runtime.cpp
  )
  target_link_libraries(knf_playback PUBLIC knf_native)
  knf_warnings(knf_playback)

  if(KNF_BUILD_STANDALONE OR (KNF_BUILD_CLAP AND KNF_BUILD_EDITOR))
    add_subdirectory(src/host/editor)
  endif()
  if(KNF_BUILD_CLAP)
    add_subdirectory(src/host/clap)
  endif()
  if(KNF_BUILD_STANDALONE)
    include(cmake/audio.cmake)
    add_subdirectory(src/host/standalone)
  endif()
endif()

include(CTest)
if(BUILD_TESTING)
  add_subdirectory(test)
endif()

find_program(CLANG_FORMAT NAMES clang-format clang-format-23 clang-format-22)
if(CLANG_FORMAT)
  file(GLOB_RECURSE format_files CONFIGURE_DEPENDS "src/*.hpp" "src/*.cpp" "src/*.mm" "test/*.hpp" "test/*.cpp")
  add_custom_target(knf-format COMMAND "${CLANG_FORMAT}" -i ${format_files} VERBATIM)
endif()
