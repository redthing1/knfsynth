# Build KNF

Install CMake 3.25+ and [Bun](https://bun.com/) 1.4+.

## Browser

```sh
cmake --workflow --preset web
```

Open `build/web/index.html`. It works offline.

## Desktop

Use a C++20 compiler and the tools for your platform.

| Platform | Build requirements | CLAP folder |
| --- | --- | --- |
| macOS | Xcode | `~/Library/Audio/Plug-Ins/CLAP` |
| Windows | Visual Studio with Desktop development with C++ and the WebView2 Runtime | `%LOCALAPPDATA%\Programs\Common\CLAP` |
| Linux | pkg-config and development packages for GTK 3, WebKitGTK 4.1 (2.40+), X11 and ALSA | `~/.clap` |

```sh
cmake --workflow --preset desktop
```

Run KNF from `build/desktop/bin/` (or its `Release` subfolder in Visual Studio).

For the plug-in, copy `KNF.clap` to your CLAP folder. On Linux, copy `KNF-editor` alongside it.
