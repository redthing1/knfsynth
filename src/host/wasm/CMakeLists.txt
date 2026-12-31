add_executable(knf_web
  banks.cpp
  documents.cpp
  ../monitor.cpp
  entry.cpp
  memory.cpp
  tables.cpp
  keyboard.cpp
  peaks.cpp
  plots.cpp
  waveform.cpp
)
target_link_libraries(knf_web PRIVATE knf_document)
knf_warnings(knf_web)
set_target_properties(knf_web PROPERTIES SUFFIX ".wasm")
target_link_options(knf_web PRIVATE -mexec-model=reactor -Wl,--strip-all -Wl,-z,stack-size=262144)
foreach(target knf knf_document knf_web)
  # an audio worklet has no stderr. libc++ can report fatal errors as wasm traps.
  target_compile_options(${target} PRIVATE -fno-exceptions -fno-rtti
    "-D_LIBCPP_VERBOSE_ABORT(...)=__builtin_trap()")
endforeach()
