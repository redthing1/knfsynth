# recent compilers embed the original data directly, even in C++20 mode.
include(CheckCXXSourceCompiles)
check_cxx_source_compiles([=[
  static constexpr unsigned char bytes[]{
  #embed __FILE__
  };
  int main() { return bytes[0]; }
]=] KNF_HAS_EMBED)

function(knf_embed target name input)
  set(output "${CMAKE_CURRENT_BINARY_DIR}/embedded/${name}.inc")
  set(script "${tools}/embed.js")
  add_custom_command(OUTPUT "${output}"
    COMMAND ${run} "${script}" "${input}" "${output}" "$<BOOL:${KNF_HAS_EMBED}>"
    DEPENDS "${input}" "${script}" "${tools}/output.js"
    VERBATIM)
  target_sources(${target} PRIVATE "${output}")
  if(KNF_HAS_EMBED)
    # suppress extension diagnostics for the generated #embed directive.
    target_include_directories(${target} SYSTEM PRIVATE "${CMAKE_CURRENT_BINARY_DIR}")
  else()
    target_include_directories(${target} PRIVATE "${CMAKE_CURRENT_BINARY_DIR}")
  endif()
endfunction()
