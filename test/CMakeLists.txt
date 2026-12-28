if(TARGET knf-assets)
  file(GLOB web_tests CONFIGURE_DEPENDS "web/*.cjs")
  add_test(NAME web COMMAND "${NODE_EXECUTABLE}" --test ${web_tests})
  add_test(NAME catalog COMMAND "${NODE_EXECUTABLE}"
    "${PROJECT_SOURCE_DIR}/tools/catalog.cjs" --check)
  add_test(NAME presets COMMAND "${NODE_EXECUTABLE}"
    "${PROJECT_SOURCE_DIR}/tools/library.cjs" --check)
  add_test(NAME browser-package COMMAND "${NODE_EXECUTABLE}"
    "${PROJECT_SOURCE_DIR}/tools/bundle.cjs" "${esbuild_SOURCE_DIR}" --check)
endif()

if(CMAKE_CROSSCOMPILING)
  return()
endif()

if(TARGET knf_view)
  add_executable(knf_preferences_test knf/preferences.cpp)
  target_link_libraries(knf_preferences_test PRIVATE knf_view)
  add_test(NAME preferences COMMAND knf_preferences_test)

  add_executable(knf_page_test knf/page.cpp)
  target_link_libraries(knf_page_test PRIVATE knf_view)
  add_test(NAME page COMMAND knf_page_test)
  if(TARGET knf-assets)
    add_test(NAME native-package COMMAND "${NODE_EXECUTABLE}"
      "${CMAKE_CURRENT_SOURCE_DIR}/package.cjs" "${esbuild_SOURCE_DIR}" "$<TARGET_FILE:knf_page_test>")
  endif()
endif()

add_executable(knf_test
  knf/main.cpp
  knf/effects.cpp
  knf/room.cpp
  knf/string.cpp
  knf/contact.cpp
  knf/sources.cpp
  knf/wavetable.cpp
  knf/unison.cpp
  knf/patch.cpp
  knf/playing.cpp
  knf/repeat.cpp
  knf/instrument.cpp
)
target_link_libraries(knf_test PRIVATE knf)
knf_warnings(knf_test)
add_test(NAME engine COMMAND knf_test)

add_executable(knf_realtime knf/realtime.cpp knf/audio_guard.cpp)
target_link_libraries(knf_realtime PRIVATE knf)
add_test(NAME realtime COMMAND knf_realtime)

add_executable(knf_editor_test knf/editor.cpp knf/audio_guard.cpp)
target_link_libraries(knf_editor_test PRIVATE knf_library)
add_test(NAME editor COMMAND knf_editor_test)

add_executable(knf_playback_test knf/standalone.cpp knf/audio_guard.cpp)
target_link_libraries(knf_playback_test PRIVATE knf_playback knf_library)
add_test(NAME standalone COMMAND knf_playback_test)

if(TARGET knf_window)
  add_executable(knf_channel_test knf/channel.cpp)
  target_link_libraries(knf_channel_test PRIVATE knf_editor)
  add_test(NAME window_channel COMMAND knf_channel_test)
endif()

find_package(Threads REQUIRED)
add_executable(knf_session_test knf/session.cpp)
target_link_libraries(knf_session_test PRIVATE knf_library Threads::Threads)
add_test(NAME session COMMAND knf_session_test)

if(TARGET knf-assets)
  add_executable(knf_document_test knf/document.cpp)
  target_link_libraries(knf_document_test PRIVATE knf_document)
  add_test(NAME document
    COMMAND "${NODE_EXECUTABLE}" "${CMAKE_CURRENT_SOURCE_DIR}/recall.cjs"
            "$<TARGET_FILE:knf_document_test>" "$<TARGET_FILE:knf_session_test>")
endif()

if(TARGET knf_clap)
  add_executable(knf_clap_test
    clap/host.cpp
    clap/performance.cpp
    clap/state.cpp
  )
  target_compile_features(knf_clap_test PRIVATE cxx_std_20)
  target_link_libraries(knf_clap_test PRIVATE knf_clap_headers ${CMAKE_DL_LIBS})
  knf_warnings(knf_clap_test)
  add_dependencies(knf_clap_test knf_clap)

  set(trial "${CMAKE_CURRENT_BINARY_DIR}/trial")
  configure_file(../library/voice/bass.knf.json "${trial}/KNF Voice.knf.json" COPYONLY)
  configure_file(../library/drum/kit.knf.json "${trial}/KNF Drum.knf.json" COPYONLY)
  foreach(kind Voice Drum)
    file(GENERATE OUTPUT "${trial}/KNF ${kind}.events"
      CONTENT "48000 8192\n17 on 1 36 93\n305 value 101 0 51\n3011 off 1 36 0\n")
  endforeach()
  add_test(NAME plugin
    COMMAND knf_clap_test "$<TARGET_FILE:knf_clap>" WORKING_DIRECTORY "${trial}")

  if(TARGET knf-assets)
    add_test(NAME plugin-web
      COMMAND "${NODE_EXECUTABLE}" "${CMAKE_CURRENT_SOURCE_DIR}/clap/recall.cjs"
              "$<TARGET_FILE:knf_clap_test>" "$<TARGET_FILE:knf_clap>")
  endif()
endif()
