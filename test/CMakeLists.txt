if(KNF_WEB_ONLY OR KNF_HAS_EDITOR)
  function(knf_script name)
    add_test(NAME ${name} COMMAND "${BUN_EXECUTABLE}" --no-install ${ARGN}
      WORKING_DIRECTORY "${PROJECT_SOURCE_DIR}")
    set_tests_properties(${name} PROPERTIES ENVIRONMENT "KNF_GENERATED=${KNF_GENERATED}")
  endfunction()

  file(GLOB web_tests CONFIGURE_DEPENDS "web/*.cjs")
  knf_script(web test --parallel=4 --timeout=60000 ${web_tests})
endif()

if(KNF_WEB_ONLY)
  return()
endif()

if(TARGET knf_view)
  add_executable(knf_preferences_test knf/preferences.cpp)
  target_link_libraries(knf_preferences_test PRIVATE knf_view)
  add_test(NAME preferences COMMAND knf_preferences_test)

  add_executable(knf_page_test knf/page.cpp)
  target_link_libraries(knf_page_test PRIVATE knf_view)
  add_test(NAME page COMMAND knf_page_test)
  knf_script(native-package test/package.cjs "$<TARGET_FILE:knf_page_test>")
endif()

add_executable(knf_test
  knf/main.cpp
  knf/spectrum.cpp
  knf/effects.cpp
  knf/compressor.cpp
  knf/lift.cpp
  knf/delay.cpp
  knf/trails.cpp
  knf/pitch_shift.cpp
  knf/follower.cpp
  knf/room.cpp
  knf/shifter.cpp
  knf/phaser.cpp
  knf/diffuser.cpp
  knf/convolver.cpp
  knf/snare.cpp
  knf/string.cpp
  knf/comb.cpp
  knf/bridge.cpp
  knf/contact.cpp
  knf/receive.cpp
  knf/sources.cpp
  knf/source_peak.cpp
  knf/formant.cpp
  knf/operator.cpp
  knf/wrap.cpp
  knf/projected_cycle.cpp
  knf/wavetable.cpp
  knf/unison.cpp
  knf/patch.cpp
  knf/playing.cpp
  knf/repeat.cpp
  knf/part_stack.cpp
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

if(KNF_HAS_EDITOR)
  add_executable(knf_document_test knf/document.cpp)
  target_link_libraries(knf_document_test PRIVATE knf_document)
  knf_script(document test/recall.cjs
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
  if(TARGET knf_editor)
    target_compile_definitions(knf_clap_test PRIVATE KNF_EDITOR)
  endif()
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

  if(KNF_HAS_EDITOR)
    knf_script(plugin-web test/clap/recall.cjs
      "$<TARGET_FILE:knf_clap_test>" "$<TARGET_FILE:knf_clap>")
  endif()
endif()
