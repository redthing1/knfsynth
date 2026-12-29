find_program(BUN_EXECUTABLE bun REQUIRED)
set(KNF_GENERATED "${PROJECT_BINARY_DIR}/generated")
set(tools "${PROJECT_SOURCE_DIR}/tools")
set(run "${BUN_EXECUTABLE}" --no-install)

set(catalog "${KNF_GENERATED}/knf/patch/catalog.hpp")
add_custom_command(OUTPUT "${catalog}"
  COMMAND ${run} "${tools}/catalog.js" "${catalog}"
  DEPENDS tools/catalog.js tools/output.js src/knf/patch/catalog.js
  VERBATIM)
add_custom_target(knf_catalog DEPENDS "${catalog}")

set(meters "${KNF_GENERATED}/host/meters.hpp")
add_custom_command(OUTPUT "${meters}"
  COMMAND ${run} "${tools}/meters.js" "${meters}"
  DEPENDS tools/meters.js tools/output.js src/host/monitor.js
  VERBATIM)
add_custom_target(knf_meters DEPENDS "${meters}")

file(GLOB_RECURSE sounds CONFIGURE_DEPENDS "library/*.json")
set(bank "${KNF_GENERATED}/library.js")
add_custom_command(OUTPUT "${bank}" "${KNF_GENERATED}/presets.inc"
  COMMAND ${run} "${tools}/library.js" "${KNF_GENERATED}"
  DEPENDS tools/library.js tools/output.js ${sounds}
  VERBATIM)
add_custom_target(knf_bank DEPENDS "${bank}" "${KNF_GENERATED}/presets.inc")

if(NOT KNF_WEB_ONLY AND NOT KNF_HAS_EDITOR)
  return()
endif()

include(wasi)
set(engine "${KNF_GENERATED}/engine.js")
add_custom_command(OUTPUT "${engine}"
  COMMAND ${run} "${tools}/engine.js" "${knf_wasm_file}" "${engine}"
  DEPENDS tools/engine.js tools/output.js knf_wasm "${knf_wasm_file}"
  VERBATIM)

file(GLOB_RECURSE editor CONFIGURE_DEPENDS
  "src/*.js" "src/editor/*.html" "src/editor/*.css" "src/editor/*.ttf")
list(APPEND editor tools/bundle.js tools/page.js tools/finish.js tools/output.js)

if(KNF_WEB_ONLY)
  set(page "${PROJECT_BINARY_DIR}/index.html")
  set(site "${PROJECT_SOURCE_DIR}/src/host/web/site")
  set(hosted "${KNF_GENERATED}/index.html")
  add_custom_command(OUTPUT "${page}" "${hosted}"
    COMMAND ${run} "${tools}/bundle.js" "${page}" "${KNF_GENERATED}"
    WORKING_DIRECTORY "${PROJECT_SOURCE_DIR}"
    DEPENDS ${editor} "${engine}" "${bank}" tools/site.js
            "${site}/manifest.webmanifest" "${site}/icon.svg"
    VERBATIM)
  add_custom_target(knf_browser ALL DEPENDS "${page}" "${hosted}")
  install(FILES "${hosted}" DESTINATION . COMPONENT browser)
  install(DIRECTORY "${site}/" DESTINATION . COMPONENT browser)
else()
  set(page "${KNF_GENERATED}/editor.html")
  add_custom_command(OUTPUT "${page}"
    COMMAND ${run} "${tools}/bundle.js" "${page}"
    WORKING_DIRECTORY "${PROJECT_SOURCE_DIR}"
    DEPENDS ${editor}
    VERBATIM)
  add_custom_target(knf_editor_assets DEPENDS "${page}" "${engine}")
endif()
