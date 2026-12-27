add_library(knf_clap MODULE
  discovery.cpp
  entry.cpp
  parameters.cpp
  process.cpp
  state.cpp
)
target_link_libraries(knf_clap PRIVATE knf_library knf_clap_headers knf_json)
if(TARGET knf_editor)
  target_sources(knf_clap PRIVATE gui.cpp gestures.cpp)
  if(TARGET knf_window)
    target_sources(knf_clap PRIVATE linux.cpp)
    add_dependencies(knf_clap knf_window)
  endif()
  target_compile_definitions(knf_clap PRIVATE KNF_EDITOR)
  target_link_libraries(knf_clap PRIVATE knf_editor)
endif()
knf_warnings(knf_clap)
target_compile_definitions(knf_clap PRIVATE
  KNF_VERSION="${PROJECT_VERSION}"
  KNF_IDENTIFIER="${KNF_IDENTIFIER}"
)

set_target_properties(knf_clap PROPERTIES
  OUTPUT_NAME KNF PREFIX ""
  LIBRARY_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/bin"
)
if(APPLE)
  target_link_options(knf_clap PRIVATE "LINKER:-exported_symbol,_clap_entry")
  set_target_properties(knf_clap PROPERTIES
    BUNDLE TRUE BUNDLE_EXTENSION clap
    MACOSX_BUNDLE_INFO_PLIST "${CMAKE_CURRENT_SOURCE_DIR}/Info.plist.in"
  )
else()
  set_target_properties(knf_clap PROPERTIES SUFFIX ".clap")
  if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
    set(exports "${CMAKE_CURRENT_SOURCE_DIR}/exports.map")
    target_link_options(knf_clap PRIVATE "LINKER:--version-script=${exports}")
    set_property(TARGET knf_clap APPEND PROPERTY LINK_DEPENDS "${exports}")
  elseif(MINGW)
    target_link_options(knf_clap PRIVATE -static)
  endif()
endif()
install(TARGETS knf_clap COMPONENT plugin LIBRARY DESTINATION . RUNTIME DESTINATION . BUNDLE DESTINATION .)
