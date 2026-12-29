add_library(knf_document STATIC
  batch.cpp
  conversion.cpp
  document.cpp
  drawing.cpp
  modules.cpp
  patch.cpp
  recordings.cpp
  returns.cpp
  table.cpp
  update.cpp
  wires.cpp
)
target_link_libraries(knf_document PUBLIC knf PRIVATE knf_json)
knf_warnings(knf_document)
