#include "host/editor/preferences.hpp"
#include "host/editor/view.hpp"

#define NOMINMAX
#include <windows.h>

#include <WebView2.h>
#include <commctrl.h>
#include <commdlg.h>
#include <ole2.h>
#include <shlwapi.h>
#include <wrl/client.h>

#include <algorithm>
#include <atomic>
#include <fstream>
#include <utility>

namespace knf::host::editor {
namespace {
using Microsoft::WRL::ComPtr;
constexpr wchar_t address[] = L"https://knf.invalid/";
constexpr UINT save_request = WM_APP + 1;

auto environment_loader() {
#ifdef __MINGW32__
  // Resolve the loader relative to the plug-in, never the DAW or its working directory.
  using loader = decltype(&CreateCoreWebView2EnvironmentWithOptions);
  static const auto create = []() -> loader {
    HMODULE module{};
    if (!GetModuleHandleExW(
            GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS |
                GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
            address,
            &module
        )) {
      return nullptr;
    }
    std::wstring path(32768, L'\0');
    const auto length = GetModuleFileNameW(module, path.data(), DWORD(path.size()));
    if (!length || length >= path.size()) {
      return nullptr;
    }
    path.resize(length);
    const auto file = std::filesystem::path(path).parent_path() / L"WebView2Loader.dll";
    auto dll = LoadLibraryExW(
        file.c_str(), nullptr, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32
    );
    return dll ? reinterpret_cast<loader>(
                     GetProcAddress(dll, "CreateCoreWebView2EnvironmentWithOptions")
                 )
               : nullptr;
  }();
  return create;
#else
  return &CreateCoreWebView2EnvironmentWithOptions;
#endif
}

std::wstring wide(std::string_view text) {
  const int size = MultiByteToWideChar(CP_UTF8, 0, text.data(), int(text.size()), nullptr, 0);
  std::wstring result(size, L'\0');
  MultiByteToWideChar(CP_UTF8, 0, text.data(), int(text.size()), result.data(), size);
  return result;
}

struct web_string {
  LPWSTR value{};

  ~web_string() {
    CoTaskMemFree(value);
  }

  bool local() const {
    return value && std::wstring_view(value) == address;
  }

  std::string utf8() const {
    const int size = int(wcslen(value));
    const int bytes =
        WideCharToMultiByte(CP_UTF8, 0, value, size, nullptr, 0, nullptr, nullptr);
    std::string result(bytes, '\0');
    WideCharToMultiByte(CP_UTF8, 0, value, size, result.data(), bytes, nullptr, nullptr);
    return result;
  }
};

class windows_view;

// The host can close a window while WebView2 is still starting. All callbacks
// share one revocable reference, including the two asynchronous constructors.
template <class Interface, class A, class B> class handler final : public Interface {
  std::atomic<ULONG> refs{1};
  const IID& id;
  std::shared_ptr<windows_view*> owner;
  using method = HRESULT (windows_view::*)(A, B);
  method call;

public:
  handler(const IID& id, std::shared_ptr<windows_view*> owner, method call)
      : id(id), owner(std::move(owner)), call(call) {}

  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID iid, void** result) noexcept override {
    if (!result) {
      return E_POINTER;
    }
    *result = nullptr;
    if (iid != IID_IUnknown && iid != id) {
      return E_NOINTERFACE;
    }
    *result = static_cast<Interface*>(this);
    AddRef();
    return S_OK;
  }

  ULONG STDMETHODCALLTYPE AddRef() noexcept override {
    return ++refs;
  }

  ULONG STDMETHODCALLTYPE Release() noexcept override {
    const auto count = --refs;
    if (!count) {
      delete this;
    }
    return count;
  }

  HRESULT STDMETHODCALLTYPE Invoke(A a, B b) noexcept override try {
    return *owner ? ((*owner)->*call)(a, b) : S_OK;
  } catch (...) {
    return E_FAIL;
  }
};

class windows_view final : public view {
  std::shared_ptr<windows_view*> owner = std::make_shared<windows_view*>(this);
  HWND frame{};
  extent size;
  bool visible{};
  ComPtr<ICoreWebView2Environment> environment;
  ComPtr<ICoreWebView2Controller> controller;
  ComPtr<ICoreWebView2> web;
  std::wstring filename;
  std::string contents;

  template <class I, class A, class B>
  ComPtr<I> listen(const IID& id, HRESULT (windows_view::*fn)(A, B)) {
    ComPtr<I> listener;
    listener.Attach(new handler<I, A, B>(id, owner, fn));
    return listener;
  }

#define KNF_EVENT(type, method)                                                                \
  listen<ICoreWebView2##type##Handler>(                                                        \
      IID_ICoreWebView2##type##Handler, &windows_view::method                                  \
  )                                                                                            \
      .Get()

  void failed() {
    if (controller) {
      controller->put_IsVisible(FALSE);
    }
    SetWindowTextW(
        frame, L"KNF could not open the editor. Check the Microsoft Edge WebView2 Runtime."
    );
  }

  HRESULT created(HRESULT result, ICoreWebView2Environment* env) {
    if (FAILED(result) || !env ||
        FAILED(env->CreateCoreWebView2Controller(
            frame, KNF_EVENT(CreateCoreWebView2ControllerCompleted, attached)
        ))) {
      failed();
    } else {
      environment = env;
    }
    return S_OK;
  }

  HRESULT attached(HRESULT result, ICoreWebView2Controller* control) {
    controller = control;
    EventRegistrationToken token{};
    if (FAILED(result) || !control || FAILED(control->get_CoreWebView2(&web)) ||
        FAILED(web->AddWebResourceRequestedFilter(
            address, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT
        )) ||
        FAILED(web->add_WebResourceRequested(
            KNF_EVENT(WebResourceRequestedEvent, resource), &token
        )) ||
        FAILED(
            web->add_NavigationStarting(KNF_EVENT(NavigationStartingEvent, navigate), &token)
        ) ||
        FAILED(
            web->add_NewWindowRequested(KNF_EVENT(NewWindowRequestedEvent, popup), &token)
        ) ||
        FAILED(web->add_WebMessageReceived(
            KNF_EVENT(WebMessageReceivedEvent, receive_packet), &token
        )) ||
        FAILED(web->add_ProcessFailed(KNF_EVENT(ProcessFailedEvent, crashed), &token))) {
      failed();
      return S_OK;
    }

    ComPtr<ICoreWebView2Settings> options;
    if (SUCCEEDED(web->get_Settings(&options))) {
      options->put_AreDefaultContextMenusEnabled(FALSE);
      options->put_IsStatusBarEnabled(FALSE);
      options->put_IsZoomControlEnabled(FALSE);
      ComPtr<ICoreWebView2Settings3> keys;
      if (SUCCEEDED(options->QueryInterface(
              IID_ICoreWebView2Settings3, reinterpret_cast<void**>(keys.GetAddressOf())
          ))) {
        keys->put_AreBrowserAcceleratorKeysEnabled(FALSE);
      }
    }
    resize(size);
    show(visible);
    load();
    return S_OK;
  }

  HRESULT navigate(ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* event) {
    web_string uri;
    return event->put_Cancel(FAILED(event->get_Uri(&uri.value)) || !uri.local());
  }

  HRESULT popup(ICoreWebView2*, ICoreWebView2NewWindowRequestedEventArgs* event) {
    return event->put_Handled(TRUE);
  }

  HRESULT resource(ICoreWebView2*, ICoreWebView2WebResourceRequestedEventArgs* event) {
    // The native page exceeds NavigateToString's 2 MiB limit. Serve its exact
    // bytes from memory at the only URL admitted by the navigation filter.
    const auto html = page();
    ComPtr<IStream> stream;
    stream.Attach(
        SHCreateMemStream(reinterpret_cast<const BYTE*>(html.data()), UINT(html.size()))
    );
    ComPtr<ICoreWebView2WebResourceResponse> response;
    if (!stream || FAILED(environment->CreateWebResourceResponse(
                       stream.Get(),
                       200,
                       L"OK",
                       L"Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store",
                       &response
                   ))) {
      failed();
      return E_FAIL;
    }
    return event->put_Response(response.Get());
  }

  HRESULT receive_packet(ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs* event) {
    web_string source, text;
    if (SUCCEEDED(event->get_Source(&source.value)) && source.local() &&
        SUCCEEDED(event->TryGetWebMessageAsString(&text.value)) && text.value) {
      message(text.utf8());
    }
    return S_OK;
  }

  HRESULT crashed(ICoreWebView2*, ICoreWebView2ProcessFailedEventArgs* event) {
    COREWEBVIEW2_PROCESS_FAILED_KIND kind{};
    if (SUCCEEDED(event->get_ProcessFailedKind(&kind))) {
      if (kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED) {
        terminated();
      } else if (kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED) {
        message("detached");
        failed();
      }
    }
    return S_OK;
  }

  void load() override {
    if (FAILED(web->Navigate(address))) {
      failed();
    }
  }

  void save(std::string name, std::string data) override {
    // Starting a modal loop from a WebView2 callback would block its message pump.
    if (!frame || !filename.empty() || !PostMessageW(frame, save_request, 0, 0)) {
      return;
    }
    filename = wide(name);
    contents = std::move(data);
  }

  void choose_file() {
    const auto live = owner;
    auto path = std::exchange(filename, {});
    auto bytes = std::move(contents);
    path.resize(32768);
    OPENFILENAMEW dialog{};
    dialog.lStructSize = sizeof(dialog);
    dialog.hwndOwner = GetAncestor(frame, GA_ROOT);
    dialog.lpstrFile = path.data();
    dialog.nMaxFile = DWORD(path.size());
    dialog.lpstrDefExt = std::wstring_view(path.c_str()).ends_with(L".mid") ? L"mid" : L"json";
    dialog.Flags = OFN_OVERWRITEPROMPT | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR;
    if (!GetSaveFileNameW(&dialog)) {
      return;
    }
    std::ofstream file(std::filesystem::path(path.c_str()), std::ios::binary);
    file.write(bytes.data(), std::streamsize(bytes.size()));
    file.close();
    if (!file && *live) {
      (*live)->reply(R"({"error":"Could not save file"})");
    }
  }

  static LRESULT CALLBACK
  procedure(HWND window, UINT event, WPARAM w, LPARAM l, UINT_PTR, DWORD_PTR data) noexcept {
    auto& self = *reinterpret_cast<windows_view*>(data);
    if (event == save_request) {
      try {
        self.choose_file();
      } catch (...) {
        // Keep allocation and filesystem failures inside the Windows callback.
      }
      return 0;
    }
    if (event == WM_NCDESTROY) {
      self.frame = nullptr;
      RemoveWindowSubclass(window, procedure, 0);
    }
    return DefSubclassProc(window, event, w, l);
  }

public:
  explicit windows_view(receiver callback) : view(std::move(callback)) {}

  ~windows_view() override {
    *owner = nullptr;
    if (controller) {
      controller->Close();
    }
    web.Reset();
    controller.Reset();
    environment.Reset();
    if (frame) {
      DestroyWindow(frame);
    }
    OleUninitialize();
  }

  bool parent(uintptr_t handle) override {
    if (!handle || frame) {
      return false;
    }
    frame = CreateWindowExW(
        0,
        L"STATIC",
        L"Opening KNF…",
        WS_CHILD | WS_CLIPCHILDREN | SS_CENTER | SS_CENTERIMAGE,
        0,
        0,
        size.width,
        size.height,
        reinterpret_cast<HWND>(handle),
        nullptr,
        nullptr,
        nullptr
    );
    if (!frame || !SetWindowSubclass(frame, procedure, 0, reinterpret_cast<DWORD_PTR>(this))) {
      return false;
    }
    const auto directory = user_preferences().directory;
    const auto profile = directory / L"WebView2";
    std::error_code error;
    if (!directory.empty()) {
      std::filesystem::create_directories(profile, error);
    }
    const auto create = environment_loader();
    if (!create || directory.empty() || error ||
        FAILED(create(
            nullptr,
            profile.c_str(),
            nullptr,
            KNF_EVENT(CreateCoreWebView2EnvironmentCompleted, created)
        ))) {
      failed();
    }
    return true;
  }

#undef KNF_EVENT

  void resize(extent next) override {
    size = next;
    if (frame) {
      MoveWindow(frame, 0, 0, size.width, size.height, TRUE);
    }
    if (controller && frame) {
      // CLAP supplies physical pixels. A DAW may restore a window saved on
      // another monitor smaller than our minimum at the new monitor's DPI.
      const double dpi = GetDpiForWindow(frame) / 96.0;
      const double zoom = std::min(
          {1.0, size.width / (minimum.width * dpi), size.height / (minimum.height * dpi)}
      );
      controller->SetBoundsAndZoomFactor({0, 0, LONG(size.width), LONG(size.height)}, zoom);
    }
  }

  void show(bool show) override {
    visible = show;
    if (frame) {
      ShowWindow(frame, show ? SW_SHOWNA : SW_HIDE);
    }
    if (controller) {
      controller->put_IsVisible(show);
    }
  }

  void reply(const std::string& data) override {
    if (web) {
      web->PostWebMessageAsJson(wide(data).c_str());
    }
  }
};
} // namespace

std::unique_ptr<view> view::create(receiver callback) {
  // WebView2 owns the drop target, including when embedded on a DAW thread.
  if (FAILED(OleInitialize(nullptr))) {
    return {};
  }
  try {
    return std::make_unique<windows_view>(std::move(callback));
  } catch (...) {
    OleUninitialize();
    throw;
  }
}
} // namespace knf::host::editor
