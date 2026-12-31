set(wasm_dir "${PROJECT_BINARY_DIR}/wasm")
set(knf_wasm_file "${wasm_dir}/bin/knf_web.wasm")
set(wasm_generator "${CMAKE_GENERATOR}")
set(wasm_build "${CMAKE_COMMAND}" --build "${wasm_dir}" --config Release --target knf_web)
if(CMAKE_GENERATOR MATCHES "Visual Studio")
  # The IDE generator always uses a Windows toolset, even for the WASI sub-build.
  find_program(knf_ninja ninja REQUIRED
    HINTS "${CMAKE_GENERATOR_INSTANCE}/Common7/IDE/CommonExtensions/Microsoft/CMake/Ninja")
  set(wasm_generator Ninja)
  set(wasm_make "-DCMAKE_MAKE_PROGRAM=${knf_ninja}")
elseif(CMAKE_GENERATOR STREQUAL "Unix Makefiles")
  # Let the two builds share Make's parallel job limit.
  set(wasm_build "$(MAKE)" -C "${wasm_dir}" knf_web)
endif()

include(FetchContent)

# prefer an installed toolchain. the SDK is only needed for the shared editor.
find_path(wasi_sdk share/cmake/wasi-sdk-p1.cmake HINTS ENV WASI_SDK_PATH)
if(NOT wasi_sdk)
  string(TOLOWER "${CMAKE_HOST_SYSTEM_NAME}" os)
  string(TOLOWER "${CMAKE_HOST_SYSTEM_PROCESSOR}" arch)
  string(REPLACE "darwin" "macos" os "${os}")
  string(REPLACE "aarch64" "arm64" arch "${arch}")
  string(REPLACE "amd64" "x86_64" arch "${arch}")

  set(arm64-linux   f7e243dff54d60bcc576e94d6166b69f410f2500ae4a9ceef34315be10e77971)
  set(x86_64-linux  b761e3a0721dbae9c09a0059e5fdb2bf917d1b4a8a7b430fb3b5aafb0984b2c4)
  set(arm64-macos   9c59398106b417f8f14913380fdf0097a8cc0ff4af9eb3ce0065a859e88d49e9)
  set(x86_64-macos  87d27fa8adc68dee59bfbf2e22a6d34ef717c34d6bf1d8af2a56fc929d9ce0eb)
  set(arm64-windows 45e1c71f3e965621e7b98ebe1d37b0e4b1f77f3e8072113ffb4534e67b1a4b7c)
  set(x86_64-windows cccb5c323a9b34f0349a9b09e8804a0a7632c68c3310f4b5f437ed57d7e71d8f)
  set(host "${arch}-${os}")
  if(NOT DEFINED ${host})
    message(FATAL_ERROR "Set WASI_SDK_PATH to the installed WASI SDK directory")
  endif()
  FetchContent_Declare(wasi
    URL "https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-34/wasi-sdk-34.0-${host}.tar.gz"
    URL_HASH "SHA256=${${host}}"
    SOURCE_SUBDIR share)
  FetchContent_MakeAvailable(wasi)
  set(wasi_sdk "${wasi_SOURCE_DIR}")
endif()

# Only start the second compiler build when its inputs have changed.
file(GLOB_RECURSE wasm_sources CONFIGURE_DEPENDS
  "src/knf/*.cpp" "src/knf/*.hpp" "src/document/*.cpp" "src/document/*.hpp"
  "src/host/wasm/*.cpp" "src/host/wasm/*.hpp")
add_custom_command(OUTPUT "${knf_wasm_file}"
  COMMAND "${CMAKE_COMMAND}" -S "${PROJECT_SOURCE_DIR}" -B "${wasm_dir}"
    -G "${wasm_generator}" ${wasm_make}
    "-DCMAKE_TOOLCHAIN_FILE=${wasi_sdk}/share/cmake/wasi-sdk-p1.cmake"
    "-DCMAKE_DISABLE_PRECOMPILE_HEADERS=$<BOOL:${CMAKE_DISABLE_PRECOMPILE_HEADERS}>"
    "-DCMAKE_RUNTIME_OUTPUT_DIRECTORY_RELEASE=${wasm_dir}/bin"
    "-DKNF_GENERATED=${KNF_GENERATED}"
    "-DFETCHCONTENT_SOURCE_DIR_YYJSON=${FETCHCONTENT_SOURCE_DIR_YYJSON}"
    -DCMAKE_BUILD_TYPE=Release
  COMMAND ${wasm_build}
  DEPENDS ${wasm_sources} src/host/monitor.cpp src/host/monitor.hpp "${catalog}" "${meters}"
          CMakeLists.txt cmake/wasi.cmake cmake/yyjson.cmake src/knf/CMakeLists.txt
          src/document/CMakeLists.txt src/host/wasm/CMakeLists.txt
          "${wasi_sdk}/share/cmake/wasi-sdk-p1.cmake"
  VERBATIM)
add_custom_target(knf_wasm DEPENDS "${knf_wasm_file}")
add_dependencies(knf_wasm knf_catalog knf_meters)
