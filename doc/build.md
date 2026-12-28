# Build KNF

Use CMake 3.25 or newer and a C++20 toolchain. Run the commands from the repository root. The first configure fetches the dependencies.

## Desktop

- **macOS** requires Xcode with the macOS SDK.
- **Linux** requires pkg-config and development packages for GTK 3, WebKitGTK 4.1 (2.40+), X11 and ALSA.

```sh
cmake --workflow --preset desktop
```

The workflow builds and tests the standalone app and CLAP plug-in. Open `KNF.app` or `KNF` in `build/desktop/bin/`. For an incremental build, run `cmake --build --preset desktop --parallel --target knf_app knf_clap`.

Install the plug-in with the command for your platform, then rescan in your host.

```sh
# macOS
cmake --install build/desktop --config Release --component plugin --prefix "$HOME/Library/Audio/Plug-Ins/CLAP"

# Linux
cmake --install build/desktop --config Release --component plugin --prefix "$HOME/.clap"
```

On Linux keep `KNF-editor` beside `KNF.clap`.

## CLAP with host controls

For Windows or a plug-in using the host’s own controls, build the audio and state targets without the embedded editor.

```sh
cmake -S . -B build/clap -DCMAKE_BUILD_TYPE=Release -DKNF_BUILD_CLAP=ON -DKNF_BUILD_EDITOR=OFF
cmake --build build/clap --config Release --parallel
ctest --test-dir build/clap -C Release --output-on-failure
```

On Windows install from PowerShell with `cmake --install build/clap --config Release --prefix "$env:LOCALAPPDATA\Programs\Common\CLAP"`.

## Rebuild packaged assets

Desktop builds use the packaged editor and factory sounds. To regenerate them, use Node.js 22.13+.

| Changed | Run |
| --- | --- |
| [Factory sounds](../library/) | `node tools/library.cjs` |
| [Editor](../src/editor/) or [controls](../src/knf/patch/catalog.js) | Configure with `cmake --preset desktop -DKNF_WEB_TOOLS=ON`, then run `cmake --build --preset desktop --target knf-assets` |
| [Engine](../src/knf/) or WebAssembly bindings | Set `WASI_SDK_PATH` to the [WASI SDK](https://github.com/WebAssembly/wasi-sdk/releases) directory and run `cmake --workflow --preset web` |

Rebuild the desktop targets to embed changed assets. Reload [the browser instrument](../web/index.html) to use them offline.
