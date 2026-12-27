include_guard(GLOBAL)
include(FetchContent)
if(POLICY CMP0135)
  cmake_policy(SET CMP0135 NEW)
endif()

# one portable build tool for packaging the editor and audio worklet.
FetchContent_Declare(esbuild
  URL "https://registry.npmjs.org/esbuild-wasm/-/esbuild-wasm-0.28.2.tgz"
  URL_HASH SHA512=19c715c21bf79a63945501c2426d8ec7fadbcbc9ff12a530bd9c44e8f8df8a4aeafe55b0f60f565ffbbd1329169e9a2ddcaa3a8f8dba0e041d79adb158a20040
  SOURCE_SUBDIR lib
)
FetchContent_MakeAvailable(esbuild)
