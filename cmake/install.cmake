# Keep the component installs usable with an explicit prefix for packaging.
if(platform STREQUAL "Windows")
  file(TO_CMAKE_PATH "$ENV{LOCALAPPDATA}" home)
  set(app "Programs/KNF")
  set(clap "Programs/Common/CLAP")
elseif(platform STREQUAL "Darwin")
  set(home "$ENV{HOME}")
  set(app "Applications")
  set(clap "Library/Audio/Plug-Ins/CLAP")
else()
  set(home "$ENV{HOME}")
  set(app ".local")
  set(clap ".clap")
endif()

if(NOT IS_ABSOLUTE "${home}")
  message(FATAL_ERROR "Could not locate the current user's install folder")
endif()

function(install_component component folder)
  execute_process(
    COMMAND "${CMAKE_COMMAND}" --install . --config "${config}"
            --component "${component}" --prefix "${home}/${folder}"
    COMMAND_ERROR_IS_FATAL ANY)
endfunction()

install_component(standalone "${app}")
install_component(plugin "${clap}")

if(platform STREQUAL "Windows" AND CMAKE_HOST_WIN32)
  execute_process(COMMAND powershell.exe -NoProfile -NonInteractive -Command [=[
    $ErrorActionPreference = 'Stop'
    $programs = [Environment]::GetFolderPath('Programs')
    $shell = New-Object -ComObject WScript.Shell
    $link = $shell.CreateShortcut((Join-Path $programs 'KNF.lnk'))
    $link.TargetPath = Join-Path $env:LOCALAPPDATA 'Programs\KNF\bin\KNF.exe'
    $link.Save()
  ]=] COMMAND_ERROR_IS_FATAL ANY)
endif()
