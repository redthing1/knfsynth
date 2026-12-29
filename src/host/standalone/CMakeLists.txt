add_executable(knf_app MACOSX_BUNDLE
  application.cpp
  input.cpp
  output.cpp
)
target_link_libraries(knf_app PRIVATE knf_playback knf_devices knf_json knf_view)
set_target_properties(knf_app PROPERTIES OUTPUT_NAME KNF)
knf_warnings(knf_app)

set(app_id "${KNF_IDENTIFIER}.application")
if(APPLE)
  target_sources(knf_app PRIVATE mac.mm KNF.icns)
  set_source_files_properties(mac.mm PROPERTIES COMPILE_OPTIONS -fobjc-arc)
  set_source_files_properties(KNF.icns PROPERTIES MACOSX_PACKAGE_LOCATION Resources)
  set_target_properties(knf_app PROPERTIES
    OBJCXX_STANDARD 20 OBJCXX_STANDARD_REQUIRED ON
    MACOSX_BUNDLE_BUNDLE_NAME KNF
    MACOSX_BUNDLE_GUI_IDENTIFIER ${app_id}
    MACOSX_BUNDLE_ICON_FILE KNF.icns
    MACOSX_BUNDLE_SHORT_VERSION_STRING "${PROJECT_VERSION}"
    MACOSX_BUNDLE_BUNDLE_VERSION "${PROJECT_VERSION}")
  target_link_libraries(knf_app PRIVATE "-framework Cocoa")
elseif(WIN32)
  enable_language(RC)
  target_sources(knf_app PRIVATE windows.cpp icon.rc)
  target_include_directories(knf_app PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}")
  set_source_files_properties(icon.rc PROPERTIES OBJECT_DEPENDS "${CMAKE_CURRENT_SOURCE_DIR}/KNF.ico")
  set_target_properties(knf_app PROPERTIES WIN32_EXECUTABLE TRUE)
  target_link_libraries(knf_app PRIVATE shell32 ole32)
  if(MINGW)
    target_link_options(knf_app PRIVATE -municode -static)
  endif()
else()
  target_sources(knf_app PRIVATE linux.cpp)
  target_compile_definitions(knf_app PRIVATE KNF_APP_ID="${app_id}")
  knf_embed(knf_app icon "${CMAKE_CURRENT_SOURCE_DIR}/KNF.png")
  # The desktop session may not put the user's bin directory on PATH.
  set(launcher "${CMAKE_CURRENT_BINARY_DIR}/${app_id}.desktop")
  install(CODE "
    set(app_id \"${app_id}\")
    configure_file(\"${CMAKE_CURRENT_SOURCE_DIR}/knf.desktop.in\" \"${launcher}\" @ONLY)
  " COMPONENT standalone)
  install(FILES "${launcher}" DESTINATION share/applications COMPONENT standalone)
  install(FILES KNF.png DESTINATION share/icons/hicolor/256x256/apps
    RENAME "${app_id}.png" COMPONENT standalone)
  install(FILES "${PROJECT_SOURCE_DIR}/src/host/web/site/icon.svg"
    DESTINATION share/icons/hicolor/scalable/apps RENAME "${app_id}.svg" COMPONENT standalone)
endif()

install(TARGETS knf_app COMPONENT standalone BUNDLE DESTINATION . RUNTIME DESTINATION bin)
