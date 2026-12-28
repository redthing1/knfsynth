include(FetchContent)

# only the standalone host needs device access. compile the two translation
# units directly to keep upstream tools, examples and build scripts out.
FetchContent_Declare(miniaudio
  URL "https://codeload.github.com/mackron/miniaudio/tar.gz/refs/tags/0.11.26"
  URL_HASH SHA256=838ba55a21c9142adf7b76bdc4351e5cd8b7ae128f46b25ec25f94ae9969c600
  SOURCE_SUBDIR include
)
FetchContent_Declare(rtmidi
  URL "https://codeload.github.com/thestk/rtmidi/tar.gz/refs/tags/6.1.0"
  URL_HASH SHA256=809ce56bfa67b80afcfa566927ce242a60b6f4c1bacc7e89486fbcf5624c5721
  SOURCE_SUBDIR include
)
FetchContent_MakeAvailable(miniaudio rtmidi)

find_package(Threads REQUIRED)
add_library(knf_devices STATIC
  "${miniaudio_SOURCE_DIR}/miniaudio.c"
  "${rtmidi_SOURCE_DIR}/RtMidi.cpp"
)
target_compile_features(knf_devices PRIVATE cxx_std_17)
target_include_directories(knf_devices SYSTEM PUBLIC
  "${miniaudio_SOURCE_DIR}" "${rtmidi_SOURCE_DIR}")
target_compile_definitions(knf_devices PUBLIC
  MA_ENABLE_ONLY_SPECIFIC_BACKENDS
  MA_NO_RESOURCE_MANAGER MA_NO_NODE_GRAPH MA_NO_ENGINE MA_NO_GENERATION
  MA_NO_DECODING MA_NO_ENCODING MA_NO_CUSTOM MA_NO_NULL
)
target_compile_definitions(knf_devices INTERFACE RTMIDI_USE_NAMESPACE)
target_link_libraries(knf_devices PRIVATE Threads::Threads)

if(APPLE)
  target_compile_definitions(knf_devices PUBLIC MA_ENABLE_COREAUDIO MA_NO_RUNTIME_LINKING)
  target_compile_definitions(knf_devices PRIVATE RTMIDI_API_CORE)
  target_link_libraries(knf_devices PRIVATE
    "-framework CoreAudio" "-framework CoreFoundation" "-framework CoreServices"
    "-framework CoreMIDI" "-framework AudioToolbox")
elseif(WIN32)
  target_compile_definitions(knf_devices PUBLIC MA_ENABLE_WASAPI)
  target_compile_definitions(knf_devices PRIVATE RTMIDI_API_WINMM)
  target_link_libraries(knf_devices PRIVATE winmm ole32)
elseif(CMAKE_SYSTEM_NAME STREQUAL "Linux")
  find_package(PkgConfig REQUIRED)
  pkg_check_modules(ALSA REQUIRED IMPORTED_TARGET alsa)
  target_compile_definitions(knf_devices PUBLIC MA_ENABLE_PULSEAUDIO MA_ENABLE_ALSA)
  target_compile_definitions(knf_devices PRIVATE RTMIDI_API_ALSA)
  target_link_libraries(knf_devices PRIVATE PkgConfig::ALSA ${CMAKE_DL_LIBS} m)
endif()
