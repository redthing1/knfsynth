#include "host/standalone/application.hpp"

#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>

#include <shellapi.h>

#include <algorithm>

namespace {
using namespace knf::host;
constexpr auto style = WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN;

POINT outer_size(editor::extent size, UINT dpi) {
  RECT bounds{0, 0, MulDiv(size.width, dpi, 96), MulDiv(size.height, dpi, 96)};
  AdjustWindowRectExForDpi(&bounds, style, FALSE, 0, dpi);
  return {bounds.right - bounds.left, bounds.bottom - bounds.top};
}

LRESULT CALLBACK procedure(HWND window, UINT event, WPARAM w, LPARAM l) {
  auto* app =
      reinterpret_cast<standalone::application*>(GetWindowLongPtrW(window, GWLP_USERDATA));
  switch (event) {
  case WM_GETMINMAXINFO:
    reinterpret_cast<MINMAXINFO*>(l)->ptMinTrackSize =
        outer_size(editor::minimum, GetDpiForWindow(window));
    return 0;
  case WM_DPICHANGED: {
    const auto& r = *reinterpret_cast<RECT*>(l);
    SetWindowPos(
        window,
        nullptr,
        r.left,
        r.top,
        r.right - r.left,
        r.bottom - r.top,
        SWP_NOACTIVATE | SWP_NOZORDER
    );
    return 0;
  }
  case WM_SIZE:
    if (app && w != SIZE_MINIMIZED) {
      app->resize({LOWORD(l), HIWORD(l)});
    }
    return 0;
  case WM_TIMER:
    if (app) {
      app->check();
    }
    return 0;
  case WM_CLOSE:
    PostQuitMessage(0);
    return 0;
  }
  return DefWindowProcW(window, event, w, l);
}

int run(HINSTANCE instance, int show) {
  int count{};
  auto** args = CommandLineToArgvW(GetCommandLineW(), &count);
  const std::filesystem::path file(count > 1 ? args[1] : L"");
  LocalFree(args);
  auto app = std::make_unique<standalone::application>();
  if (!app->open(file)) {
    MessageBoxW(nullptr, L"KNF could not load the patch.", L"KNF", MB_ICONERROR);
    return 1;
  }

  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = procedure;
  wc.hInstance = instance;
  // Windows selects the small icon from the same multi-size resource.
  wc.hIcon = LoadIconW(instance, MAKEINTRESOURCEW(1));
  wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
  wc.lpszClassName = L"KNF";
  if (!RegisterClassExW(&wc)) {
    return 1;
  }
  const auto size = outer_size({}, GetDpiForSystem());
  RECT work{};
  SystemParametersInfoW(SPI_GETWORKAREA, 0, &work, 0);
  auto window = CreateWindowExW(
      0,
      wc.lpszClassName,
      L"KNF",
      style,
      CW_USEDEFAULT,
      CW_USEDEFAULT,
      std::min(size.x, work.right - work.left),
      std::min(size.y, work.bottom - work.top),
      nullptr,
      nullptr,
      instance,
      nullptr
  );
  if (!window || !app->attach(reinterpret_cast<uintptr_t>(window))) {
    return 1;
  }
  SetWindowLongPtrW(window, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(app.get()));
  RECT bounds{};
  GetClientRect(window, &bounds);
  app->resize({uint32_t(bounds.right), uint32_t(bounds.bottom)});
  SetTimer(window, 1, 2000, nullptr);
  ShowWindow(window, show);

  MSG msg{};
  while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
    TranslateMessage(&msg);
    DispatchMessageW(&msg);
  }
  KillTimer(window, 1);
  SetWindowLongPtrW(window, GWLP_USERDATA, 0);
  app.reset();
  DestroyWindow(window);
  return 0;
}
} // namespace

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR, int show) try {
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  if (FAILED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED))) {
    return 1;
  }
  const auto result = run(instance, show);
  CoUninitialize();
  return result;
} catch (...) {

  MessageBoxW(nullptr, L"KNF could not start.", L"KNF", MB_ICONERROR);
  return 1;
}
