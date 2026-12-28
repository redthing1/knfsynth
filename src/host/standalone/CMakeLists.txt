add_executable(knf_app MACOSX_BUNDLE
  application.cpp
  input.cpp
  output.cpp
)
target_link_libraries(knf_app PRIVATE knf_playback knf_devices knf_json knf_view)
set_target_properties(knf_app PROPERTIES OUTPUT_NAME KNF)
knf_warnings(knf_app)

if(APPLE)
  target_sources(knf_app PRIVATE mac.mm)
  set_source_files_properties(mac.mm PROPERTIES COMPILE_OPTIONS -fobjc-arc)
  set_target_properties(knf_app PROPERTIES
    OBJCXX_STANDARD 20 OBJCXX_STANDARD_REQUIRED ON
    MACOSX_BUNDLE_BUNDLE_NAME KNF
    MACOSX_BUNDLE_GUI_IDENTIFIER ${KNF_IDENTIFIER}.application
    MACOSX_BUNDLE_SHORT_VERSION_STRING "${PROJECT_VERSION}"
    MACOSX_BUNDLE_BUNDLE_VERSION "${PROJECT_VERSION}")
  target_link_libraries(knf_app PRIVATE "-framework Cocoa")
elseif(WIN32)
  target_sources(knf_app PRIVATE windows.cpp)
  set_target_properties(knf_app PROPERTIES WIN32_EXECUTABLE TRUE)
  target_link_libraries(knf_app PRIVATE shell32 ole32)
  if(MINGW)
    target_link_options(knf_app PRIVATE -municode -static)
  endif()
else()
  target_sources(knf_app PRIVATE linux.cpp)
endif()

install(TARGETS knf_app COMPONENT standalone BUNDLE DESTINATION . RUNTIME DESTINATION bin)
