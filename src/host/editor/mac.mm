#include "host/editor/view.hpp"

#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#include <utility>

@interface KNFWebDelegate
    : NSObject <WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate>
@property(nonatomic, assign) knf::host::editor::view* owner;
@property(nonatomic, strong) NSSavePanel* panel;
@end

@implementation KNFWebDelegate

- (void)userContentController:(WKUserContentController*)controller
      didReceiveScriptMessage:(WKScriptMessage*)message {
  if (self.owner && message.frameInfo.mainFrame &&
      [message.body isKindOfClass:NSString.class]) {
    self.owner->message([message.body UTF8String]);
  }
}

- (void)webViewWebContentProcessDidTerminate:(WKWebView*)webView {
  [self.panel cancel:nil];
  if (self.owner) {
    self.owner->terminated();
  }
}

- (void)webView:(WKWebView*)webView
    decidePolicyForNavigationAction:(WKNavigationAction*)action
                    decisionHandler:(void (^)(WKNavigationActionPolicy))decide {
  const bool local = [action.request.URL.absoluteString isEqualToString:@"about:blank"];
  decide(local ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}

- (void)webView:(WKWebView*)webView
    runOpenPanelWithParameters:(WKOpenPanelParameters*)parameters
              initiatedByFrame:(WKFrameInfo*)frame
             completionHandler:(void (^)(NSArray<NSURL*>*))done {
  if (self.panel || !webView.window || !frame.mainFrame) {
    done(nil);
    return;
  }
  NSOpenPanel* panel = [NSOpenPanel openPanel];
  panel.allowsMultipleSelection = parameters.allowsMultipleSelection;
  panel.canChooseDirectories = NO;
  self.panel = panel;
  [panel beginSheetModalForWindow:webView.window
                completionHandler:^(NSModalResponse response) {
                  self.panel = nil;
                  done(response == NSModalResponseOK ? panel.URLs : nil);
                }];
}

@end

namespace knf::host::editor {
namespace {
NSString* text(const std::string& value) {
  return [[NSString alloc] initWithBytes:value.data()
                                  length:value.size()
                                encoding:NSUTF8StringEncoding];
}

class cocoa_view final : public view {
  KNFWebDelegate* delegate;
  WKWebView* web;

  void load() override {
    [web loadHTMLString:text(page()) baseURL:nil];
  }

  void reply(const std::string& data) override {
    [web callAsyncJavaScript:@"KNF.receive(JSON.parse(packet))"
                   arguments:@{@"packet" : text(data)}
                     inFrame:nil
              inContentWorld:WKContentWorld.pageWorld
           completionHandler:nil];
  }

  void save(std::string name, std::string data) override {
    if (delegate.panel || !web.window) {
      return;
    }
    NSSavePanel* panel = [NSSavePanel savePanel];
    panel.nameFieldStringValue = text(name);
    delegate.panel = panel;
    KNFWebDelegate* handler = delegate;
    NSData* bytes = [NSData dataWithBytes:data.data() length:data.size()];
    [panel beginSheetModalForWindow:web.window
                  completionHandler:^(NSModalResponse response) {
                    handler.panel = nil;
                    if (response != NSModalResponseOK) {
                      return;
                    }
                    NSError* error = nil;
                    if (![bytes writeToURL:panel.URL options:NSDataWritingAtomic
                                     error:&error]) {
                      [NSApp presentError:error];
                    }
                  }];
  }

public:
  explicit cocoa_view(receiver callback) : view(std::move(callback)) {
    delegate = [KNFWebDelegate new];
    delegate.owner = this;
    WKWebViewConfiguration* config = [WKWebViewConfiguration new];
    config.websiteDataStore = [WKWebsiteDataStore nonPersistentDataStore];
    [config.userContentController addScriptMessageHandler:delegate name:@"knf"];
    web = [[WKWebView alloc] initWithFrame:NSZeroRect configuration:config];
    web.UIDelegate = delegate;
    web.navigationDelegate = delegate;
    web.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    web.hidden = YES;
    if (@available(macOS 12.0, *)) {
      web.underPageBackgroundColor = [NSColor colorWithWhite:.1 alpha:1];
    }
  }

  ~cocoa_view() override {
    delegate.owner = nullptr;
    [delegate.panel cancel:nil];
    [web.configuration.userContentController removeScriptMessageHandlerForName:@"knf"];
    web.UIDelegate = nil;
    web.navigationDelegate = nil;
    [web stopLoading];
    [web removeFromSuperview];
  }

  bool parent(uintptr_t handle) override {
    if (!handle || web.superview) {
      return false;
    }
    auto* parent = (__bridge NSView*)reinterpret_cast<void*>(handle);
    [parent addSubview:web];
    load();
    return true;
  }

  void resize(extent size) override {
    [web setFrameSize:NSMakeSize(size.width, size.height)];
  }

  void show(bool visible) override {
    web.hidden = !visible;
  }
};
} // namespace

std::unique_ptr<view> view::create(receiver callback) {
  if (@available(macOS 11.0, *)) {
    return std::make_unique<cocoa_view>(std::move(callback));
  }
  return {};
}
} // namespace knf::host::editor
