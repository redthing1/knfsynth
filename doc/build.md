# Build KNF

Install CMake 3.25+ and [Bun](https://bun.com/) 1.4+.

## Desktop

Use a C++20 compiler and the tools for your platform.

- **macOS** — Xcode
- **Windows** — Visual Studio with Desktop development with C++ and the WebView2 Runtime
- **Linux** — pkg-config and development packages for GTK 3, WebKitGTK 4.1 (2.40+), X11 and ALSA

Configure once, then build the app and CLAP plug-in together.

```sh
cmake --preset desktop
cmake --build --preset desktop --parallel
```

Run KNF from `build/desktop/bin/` or install both for your account.

```sh
cmake --build --preset install
```

## Browser

```sh
cmake --preset web
cmake --build --preset web --parallel
```

Open `build/web/index.html`. It works offline.

## Tests

```sh
cmake --workflow --preset desktop
cmake --workflow --preset web
```
