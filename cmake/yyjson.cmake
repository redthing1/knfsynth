include(FetchContent)
if(POLICY CMP0135)
  cmake_policy(SET CMP0135 NEW)
endif()

# compile just the JSON library. upstream build scripts and optional tools stay unused.
FetchContent_Declare(yyjson
  URL "https://codeload.github.com/ibireme/yyjson/tar.gz/refs/tags/0.13.0"
  URL_HASH SHA256=34e0f62a2bc11ab20d601e8ca1cc2b2079503aa45119a19133d89d19b94a0fae
  SOURCE_SUBDIR src
)
FetchContent_MakeAvailable(yyjson)
add_library(knf_json STATIC "${yyjson_SOURCE_DIR}/src/yyjson.c")
target_include_directories(knf_json SYSTEM PUBLIC "${yyjson_SOURCE_DIR}/src")
target_compile_definitions(knf_json PUBLIC
  YYJSON_DISABLE_INCR_READER=1
  YYJSON_DISABLE_FILE=1
  YYJSON_DISABLE_UTILS=1
  YYJSON_DISABLE_NON_STANDARD=1
)
