set(controls "${KNF_GENERATED}/parameters.inc")
add_custom_command(OUTPUT "${controls}"
  COMMAND ${run} "${tools}/parameters.js" "${controls}"
  DEPENDS "${tools}/parameters.js" "${tools}/output.js" ../knf/patch/catalog.js
  VERBATIM)

add_library(knf_native STATIC
  "${controls}"
  monitor.cpp
  editor/commands.cpp
  editor/connection.cpp
  editor/display.cpp
  editor/feedback.cpp
  editor/recorder.cpp
  native/parameter.cpp
  native/performance.cpp
  native/session.cpp
  native/sound.cpp
  native/waves.cpp
)
add_dependencies(knf_native knf_meters)
target_link_libraries(knf_native PUBLIC knf_document PRIVATE knf_json)
knf_warnings(knf_native)

add_library(knf_library STATIC EXCLUDE_FROM_ALL native/library.cpp)
target_link_libraries(knf_library PUBLIC knf_native)
add_dependencies(knf_library knf_bank)
knf_embed(knf_library library "${KNF_GENERATED}/library.js")
knf_warnings(knf_library)

add_library(knf_playback STATIC EXCLUDE_FROM_ALL
  standalone/midi_queue.cpp
  standalone/runtime.cpp
)
target_link_libraries(knf_playback PUBLIC knf_native)
knf_warnings(knf_playback)

if(KNF_HAS_EDITOR)
  add_subdirectory(editor)
endif()
if(KNF_BUILD_CLAP)
  add_subdirectory(clap)
endif()
if(KNF_BUILD_STANDALONE)
  include(audio)
  add_subdirectory(standalone)
endif()

if(TARGET knf_app AND TARGET knf_clap)
  add_custom_target(knf_install
    COMMAND "${CMAKE_COMMAND}" "-Dplatform=${CMAKE_SYSTEM_NAME}" "-Dconfig=$<CONFIG>"
            -P "${PROJECT_SOURCE_DIR}/cmake/install.cmake"
    WORKING_DIRECTORY "${PROJECT_BINARY_DIR}"
    DEPENDS knf_app knf_clap
    VERBATIM)
endif()
