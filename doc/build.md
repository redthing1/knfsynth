# Build KNF

Use CMake 3.25+, [Bun](https://bun.com/) 1.4+ and a C++20 compiler. Run these commands from the repository root.

## Browser

```sh
cmake --workflow --preset web
```

Open `build/web/index.html` directly or serve it as a static page. The file is self-contained.

The editor build uses `WASI_SDK_PATH` if set, otherwise it fetches the WASI SDK.

## Desktop

- **macOS** requires Xcode with the macOS SDK.
- **Linux** requires pkg-config and development packages for GTK 3, WebKitGTK 4.1 (2.40+), X11 and ALSA.

```sh
cmake --workflow --preset desktop
```

Open `KNF.app` or `KNF` in `build/desktop/bin/`. For an incremental build, run `cmake --build --preset desktop --parallel --target knf_app knf_clap`.

Install the plug-in with the command for your platform, then rescan in your host.

```sh
# macOS
cmake --install build/desktop --config Release --component plugin --prefix "$HOME/Library/Audio/Plug-Ins/CLAP"

# Linux
cmake --install build/desktop --config Release --component plugin --prefix "$HOME/.clap"
```

On Linux keep `KNF-editor` beside `KNF.clap`.

## CLAP with host controls

Build the plug-in with the host’s own controls on Windows, macOS or Linux.

```sh
cmake -S . -B build/clap -DCMAKE_BUILD_TYPE=Release -DKNF_BUILD_CLAP=ON -DKNF_BUILD_EDITOR=OFF
cmake --build build/clap --config Release --parallel
ctest --test-dir build/clap -C Release --output-on-failure
```

On Windows install from PowerShell with `cmake --install build/clap --config Release --prefix "$env:LOCALAPPDATA\Programs\Common\CLAP"`.
