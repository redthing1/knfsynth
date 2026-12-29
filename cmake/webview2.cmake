include(FetchContent)

set(webview2_version 1.0.4443.33)
FetchContent_Declare(webview2
  URL "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/${webview2_version}/microsoft.web.webview2.${webview2_version}.nupkg"
  URL_HASH SHA256=a570cb0767db31c525040c4f889aa32cedbd71ff92d5fc2e0e98b85f9530d44b
  DOWNLOAD_NAME webview2.zip
  SOURCE_SUBDIR build/native/include
)
FetchContent_MakeAvailable(webview2)

set(sdk "${webview2_SOURCE_DIR}/build/native")
if(CMAKE_SIZEOF_VOID_P EQUAL 4)
  set(arch x86)
elseif(CMAKE_CXX_COMPILER_ARCHITECTURE_ID MATCHES "ARM64" OR
       CMAKE_GENERATOR_PLATFORM MATCHES "[Aa][Rr][Mm]64" OR
       (NOT CMAKE_GENERATOR_PLATFORM AND CMAKE_SYSTEM_PROCESSOR MATCHES "^(aarch64|ARM64|arm64)$"))
  set(arch arm64)
else()
  set(arch x64)
endif()

add_library(knf_webview2 INTERFACE)
target_include_directories(knf_webview2 SYSTEM INTERFACE "${sdk}/include")
target_link_libraries(knf_webview2 INTERFACE ole32 shlwapi version comctl32 comdlg32)
if(MINGW)
  # Microsoft's static loader uses the MSVC C++ runtime. Ship its C ABI loader
  # beside each MinGW binary, including when the DAW is in a different folder.
  if(NOT CMAKE_HOST_WIN32)
    file(CONFIGURE OUTPUT "${CMAKE_CURRENT_BINARY_DIR}/compat/EventToken.h"
      CONTENT "#include <eventtoken.h>\n")
    target_include_directories(knf_webview2 SYSTEM INTERFACE "${CMAKE_CURRENT_BINARY_DIR}/compat")
  endif()
  set(knf_loader "${sdk}/${arch}/WebView2Loader.dll")
  file(MAKE_DIRECTORY "${CMAKE_RUNTIME_OUTPUT_DIRECTORY}")
  configure_file("${knf_loader}" "${CMAKE_RUNTIME_OUTPUT_DIRECTORY}/WebView2Loader.dll" COPYONLY)
  if(KNF_BUILD_CLAP AND KNF_BUILD_EDITOR)
    install(FILES "${knf_loader}" COMPONENT plugin DESTINATION .)
  endif()
  if(KNF_BUILD_STANDALONE)
    install(FILES "${knf_loader}" COMPONENT standalone DESTINATION bin)
  endif()
else()
  target_link_libraries(knf_webview2 INTERFACE "${sdk}/${arch}/WebView2LoaderStatic.lib")
endif()
