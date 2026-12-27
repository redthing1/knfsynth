include(FetchContent)
if(POLICY CMP0135)
  cmake_policy(SET CMP0135 NEW)
endif()

# use just the stable C headers. no third-party build code runs.
FetchContent_Declare(clap
  URL "https://codeload.github.com/free-audio/clap/tar.gz/refs/tags/1.2.11"
  URL_HASH SHA256=a107b95a7a3e2f5aed661f2774cd0d49e4e7f8e340c33819606a1101aa700a14
  SOURCE_SUBDIR include
)
FetchContent_MakeAvailable(clap)
add_library(knf_clap_headers INTERFACE)
target_include_directories(knf_clap_headers SYSTEM INTERFACE "${clap_SOURCE_DIR}/include")
