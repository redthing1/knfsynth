set(page "${generated}/editor.cpp")
file(GLOB_RECURSE editor_files CONFIGURE_DEPENDS
  "${PROJECT_SOURCE_DIR}/src/editor/*.js" "${PROJECT_SOURCE_DIR}/src/editor/*.css"
  "${PROJECT_SOURCE_DIR}/src/editor/*.ttf"
  "${PROJECT_SOURCE_DIR}/src/knf/*.js" "${PROJECT_SOURCE_DIR}/src/host/*.js")
add_custom_command(OUTPUT "${page}"
  COMMAND "${CMAKE_COMMAND}" -E make_directory "${generated}"
  COMMAND "${NODE_EXECUTABLE}" "${PROJECT_SOURCE_DIR}/tools/editor.cjs" "${esbuild_SOURCE_DIR}" "${page}"
  DEPENDS ${editor_files} ${presets}
          "${PROJECT_SOURCE_DIR}/tools/bundle.cjs"
          "${PROJECT_SOURCE_DIR}/web/index.html"
          "${PROJECT_SOURCE_DIR}/web/generated/engine.js"
          "${PROJECT_SOURCE_DIR}/tools/library.cjs" "${PROJECT_SOURCE_DIR}/tools/editor.cjs"
  VERBATIM)

add_library(knf_view STATIC "${page}" view.cpp preferences.cpp)
target_link_libraries(knf_view PUBLIC knf_library)
knf_warnings(knf_view)

if(APPLE)
  set_target_properties(knf_view PROPERTIES OBJCXX_STANDARD 20 OBJCXX_STANDARD_REQUIRED ON)
  target_sources(knf_view PRIVATE mac.mm)
  set_source_files_properties(mac.mm PROPERTIES COMPILE_OPTIONS -fobjc-arc)
  target_link_libraries(knf_view PRIVATE "-framework WebKit" "-framework Cocoa")
  if(KNF_BUILD_CLAP AND KNF_BUILD_EDITOR)
    add_library(knf_editor ALIAS knf_view)
  endif()
elseif(CMAKE_SYSTEM_NAME STREQUAL "Linux")
  find_package(PkgConfig REQUIRED)
  pkg_check_modules(GTK REQUIRED IMPORTED_TARGET gtk+-3.0)
  pkg_check_modules(WEBKIT REQUIRED IMPORTED_TARGET webkit2gtk-4.1>=2.40)
  target_sources(knf_view PRIVATE linux/view.cpp)
  target_link_libraries(knf_view PUBLIC PkgConfig::GTK PRIVATE PkgConfig::WEBKIT)

  if(KNF_BUILD_CLAP AND KNF_BUILD_EDITOR)
    pkg_check_modules(X11 REQUIRED IMPORTED_TARGET x11)

    add_library(knf_editor STATIC linux/channel.cpp linux/window.cpp)
    target_link_libraries(knf_editor PUBLIC knf PRIVATE ${CMAKE_DL_LIBS})
    knf_warnings(knf_editor)

    add_executable(knf_window linux/main.cpp)
    target_link_libraries(knf_window PRIVATE knf_editor knf_view PkgConfig::X11)
    set_target_properties(knf_window PROPERTIES OUTPUT_NAME KNF-editor)
    knf_warnings(knf_window)
    install(TARGETS knf_window COMPONENT plugin RUNTIME DESTINATION .)
  endif()
else()
  message(FATAL_ERROR "This build has no embedded editor for ${CMAKE_SYSTEM_NAME}")
endif()
