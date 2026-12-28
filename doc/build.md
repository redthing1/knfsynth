# Building KNF

Open [web/index.html](../web/index.html) directly to play the packaged instrument. Run the commands below from the repository root when changing the code.

## App and plug-in together

On macOS install a recent Xcode toolchain and CMake 3.25 or newer. On Linux use a C++20 compiler plus the [standalone](#standalone) and [plug-in](#linux-and-windows) development packages. Run this [CMake workflow](https://cmake.org/cmake/help/v3.25/manual/cmake.1.html#run-a-workflow-preset) from the KNF directory.

```sh
cmake --workflow --preset desktop
```

It builds both instruments, their editor and the standalone app, then runs the tests. The first build fetches the pinned archives. Open `build/desktop/bin/KNF.app` on a Mac or run `build/desktop/bin/KNF` on Linux. Multi-configuration generators add a Release subdirectory inside bin. Try a patch here before installing the plug-in.

Between C++ edits, rebuild only the app and plug-in. Adjust the worker count to your machine. Set `CMAKE_BUILD_PARALLEL_LEVEL` to use the same count in the full workflow.

```sh
cmake --build --preset desktop --parallel 4 --target knf_app knf_clap
```

With REAPER closed, install the plug-in for the current user. Choose your platform’s command.

```sh
# macOS
cmake --install build/desktop --config Release --component plugin --prefix "$HOME/Library/Audio/Plug-Ins/CLAP"

# Linux
cmake --install build/desktop --config Release --component plugin --prefix "$HOME/.clap"
```

[Try a session](#try-a-session). The standalone app can stay where it was built. To copy it to your Mac’s Applications folder, use `cmake --install build/desktop --config Release --component standalone --prefix "$HOME/Applications"`.

## Native

Use a C and C++20 toolchain and CMake 3.20 or newer. The default build uses packaged assets and needs no JavaScript tools. CMake fetches the pinned [yyjson reader](https://github.com/ibireme/yyjson/releases/tag/0.13.0) once per build directory. It verifies the archive and compiles one C file. For an offline build, pass `-DFETCHCONTENT_SOURCE_DIR_YYJSON=/path/to/yyjson-0.13.0` to CMake.

```sh
cmake -S . -B build/native -DCMAKE_BUILD_TYPE=Release
cmake --build build/native --config Release
ctest --test-dir build/native -C Release --output-on-failure
```

The default generator can use Apple Clang on macOS, GCC or Clang on Linux, or Visual Studio on Windows. The player lives in `src/knf/`. The reader in `src/document/` opens a complete `.knf.json` file, checks both sides and prepares the selected graph. The host keeps the original document for saving.

## Standalone

Use the [native tools](#native). On macOS use Xcode with the macOS SDK. On Linux install pkg-config and development files for GTK 3, WebKitGTK `webkit2gtk-4.1` 2.40 or newer and ALSA. The standalone target builds [miniaudio](https://github.com/mackron/miniaudio/releases/tag/0.11.26) for playback and [RtMidi](https://github.com/thestk/rtmidi/releases/tag/6.1.0) for input from verified archives.

```sh
cmake -S . -B build/app -DCMAKE_BUILD_TYPE=Release -DKNF_BUILD_STANDALONE=ON
cmake --build build/app --config Release --parallel --target knf_app
```

Open `build/app/bin/KNF.app` on macOS or run `build/app/bin/KNF` on Linux. With a multi-configuration generator look in `bin/Release`. The Linux executable and the executable inside the Mac bundle also take a patch or A/B file as their first argument. For example, on Linux run `build/app/bin/KNF library/voice/glaze.knf.json`.

**Output** selects a device and the requested buffer size. **MIDI** connects one input. Choose Off to release it. The engine runs at 48 kHz and the device layer adapts the output rate. Core Audio and direct ALSA start at 128 frames. PulseAudio starts at 2,048 frames. Try a shorter buffer for faster response. If audio stops, the editor stays open. Try selecting System output after unplugging an interface. Save edits through the folder menu. Device choices last for this run.

## REAPER plug-in

One CLAP package supplies **KNF Voice** and **KNF Drum**. The build uses the native prerequisites above and the [CLAP 1.2.11 headers](https://github.com/free-audio/clap/tree/1.2.11/include). For an offline checkout also set `-DFETCHCONTENT_SOURCE_DIR_CLAP=/path/to/clap-1.2.11`. The editor and library are embedded. The checked-in WebAssembly package supports the editor’s graphs and file reader. Native C++ renders the music, including when the window is closed.

### macOS

To build only the plug-in with a recent Xcode toolchain, use the commands below. Close REAPER before the install step.

```sh
cmake -S . -B build/plugin -DCMAKE_BUILD_TYPE=Release \
  -DKNF_BUILD_CLAP=ON -DKNF_BUILD_EDITOR=ON
cmake --build build/plugin --config Release --parallel
ctest --test-dir build/plugin -C Release --output-on-failure
cmake --install build/plugin --config Release --prefix "$HOME/Library/Audio/Plug-Ins/CLAP"
```

CMake produces `KNF.clap` with a Cocoa window and WebKit editor.

### Linux and Windows

- **Linux with an X11 editor** uses the first three commands above. Install development files for `pkg-config`, X11 and WebKitGTK `webkit2gtk-4.1` 2.40 or newer. Run `cmake --install build/plugin --config Release --prefix "$HOME/.clap"`. Keep `KNF-editor` beside `KNF.clap`. The helper runs the GTK event loop separately. The host must support CLAP file descriptor callbacks.
- **Windows** currently exposes host controls and state. Use the same configure command on one line with `-DKNF_BUILD_EDITOR=OFF`, then build and test. In PowerShell use `cmake --install build/plugin --config Release --prefix "$env:LOCALAPPDATA\Programs\Common\CLAP"`.
- **Without an editor** on any platform use `-DKNF_BUILD_EDITOR=OFF`. The host can play and restore saved sessions. Use a build with the editor to browse and edit sounds.

### Try a session

In REAPER add KNF Voice to a track, open Undertow, and play or enter MIDI. Travel is already in the first macro slot. Right-click its name and use **Host automation** to inspect the binding. Record a sweep with the track in Touch, then return it to Read. Add KNF Drum on a second track and open Hold. Save the project, quit, reopen and play before opening either editor. The sweep and the kit should both play. **Save A + B** in the editor also creates a portable file for the web instrument.

With CLAP enabled, `ctest` also loads the built plug-in as a host would. It checks factory state, short reads and writes, parameter changes, timing, note lifetimes and audio output without opening a window. Enable [web tools](#editor) to compare the audio and saved state against the WebAssembly player.

## WebAssembly

The offline player and the embedded editor use the same module. It requires [standard WebAssembly SIMD](https://emscripten.org/docs/porting/simd.html) for the oscillator and resonator. The browser player also uses AudioWorklet. Neither needs a server or shared memory.

Install Node.js 22.13 or newer and the [WASI SDK](https://github.com/WebAssembly/wasi-sdk/releases/tag/wasi-sdk-34) for your build machine. Set `WASI_SDK_PATH` to the extracted folder. With CMake 3.25 or newer run `cmake --workflow --preset web` to build, package and test. On Windows select Ninja via `CMAKE_GENERATOR`. To run the individual steps use a separate build directory.

```sh
cmake -S . -B build/wasm -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_TOOLCHAIN_FILE="$WASI_SDK_PATH/share/cmake/wasi-sdk-p1.cmake"
cmake --build build/wasm --target knf-package
```

On Windows use Ninja for the cross build and pass `-G Ninja`. In PowerShell use `$env:WASI_SDK_PATH` and put the configure command on one line.

The packaging target checks that the player has no system imports. It updates the offline scripts, the desktop window template, the factory index and the C++ control table. Use it after changing the player or the [control catalog](../src/knf/patch/catalog.js).

## Editor

The [browser](../src/host/web/start.js) and [native window](../src/host/editor/start.js) import the [same editor](../src/editor/workspace/app.js). The browser has a separate [audio worklet](../src/host/web/worklet.js). Packaging uses [esbuild](https://esbuild.github.io/getting-started/#webassembly) to bundle local modules so double-clicking the page works offline. Only the web workflow or `KNF_WEB_TOOLS=ON` fetches its [pinned archive](../cmake/esbuild.cmake). For an offline build set `-DFETCHCONTENT_SOURCE_DIR_ESBUILD=/path/to/extracted/esbuild-wasm`.

Click the patch name to search titles, both sides, pad names and ingredients. Down moves from search into the results. Space previews the pattern, **F** marks a factory favorite and Esc cancels. **Session** keeps open files and edits until the window closes. Save the ones you want to keep.

The sliders at the top right select the window theme and open shortcuts. The browser uses local storage when available. Desktop windows share a small preferences file in `~/Library/Application Support/KNF` on macOS or `$XDG_CONFIG_HOME/knf` on Linux (default `~/.config/knf`). These choices stay outside patches and REAPER sessions.

For editor development, install Node.js 22.13 or newer. Enable web tools in an existing desktop build. After changing JavaScript, CSS or the page, run `knf-assets` to update both packages and rebuild the desktop targets. The browser reads CSS directly on reload.

```sh
cmake -S . -B build/desktop -DKNF_WEB_TOOLS=ON
cmake --build build/desktop --target knf-assets
cmake --build build/desktop --config Release
ctest --test-dir build/desktop -C Release --output-on-failure
```

## Presets

For your own sounds, click the patch name, then the folder beside the star. Select one or more saved files and click **Personal**. This leaves the originals on disk. Each editor window has its own selection. In a fixed plug-in, **Borrow parts** can read both instruments. Open and Try pattern use the current instrument.

To bundle a sound with KNF, save a single patch or an A/B pair into [library/voice](../library/voice/) or [library/drum](../library/drum/) as `my_sound.knf.json`. Names must be unique across both folders. Optional `bank` and `category` names and starting views go in [library/index.json](../library/index.json).

```sh
node tools/library.cjs
node tools/library.cjs --check
```

This updates both the offline library and its native index with Node alone. Rebuild the app or plug-in to include the new bank. Editing a sound in the running instrument requires no build.

## Checks

```sh
node --test test/web/*.cjs
node test/load.cjs
cmake --build build/native --target knf-format
```

The load run reports timing and signal energy for held notes and overlapping releases. Add `--edits` to measure cutoff moves, phrase changes and filter swaps during playback, including one held note across twelve full-size partial banks.

The format target appears when CMake finds clang-format. Use version 22 for the checked-in style. Native tests exercise signal processing, note lifetime, graph changes and allocations in the render loop. With web tools enabled, tests verify the packaged files against their sources. The recall check compares a fresh native process reading each factory file in 127-frame blocks with the packaged browser player rendering 128 frames at a time. It also checks an edited comparison with embedded samples at 44.1 and 96 kHz. Repackage after a sound change before comparing the builds. The JavaScript tests exercise the packaged player, patches and editor interactions.
