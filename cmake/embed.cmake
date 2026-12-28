if(direct)
  file(WRITE "${output}" "#embed \"${input}\"\n")
  return()
endif()

# byte lists avoid source encoding and string literal limits on MSVC.
file(READ "${input}" bytes HEX)
string(REPEAT "[0-9a-f]" 64 row)
string(REGEX REPLACE "(${row})" "\\1\n" lines "${bytes}")
string(REGEX REPLACE "([0-9a-f][0-9a-f])" "0x\\1," data "${lines}")
file(WRITE "${output}" "${data}\n")
