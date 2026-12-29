#include "host/standalone/application.hpp"
#import <Cocoa/Cocoa.h>
#include <cstdio>

namespace {
using namespace knf::host;

NSMenu* submenu(NSMenu* bar, NSString* name) {
  auto* item = [bar addItemWithTitle:name action:nullptr keyEquivalent:@""];
  item.submenu = [[NSMenu alloc] initWithTitle:name];
  return item.submenu;
}

void install_menus() {
  auto* bar = [NSMenu new];
  auto* app = submenu(bar, @"KNF");
  [app addItemWithTitle:@"Hide KNF" action:@selector(hide:) keyEquivalent:@"h"];
  [app addItem:[NSMenuItem separatorItem]];
  [app addItemWithTitle:@"Quit KNF" action:@selector(terminate:) keyEquivalent:@"q"];

  auto* edit = submenu(bar, @"Edit");
  [edit addItemWithTitle:@"Cut" action:@selector(cut:) keyEquivalent:@"x"];
  [edit addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
  [edit addItemWithTitle:@"Paste" action:@selector(paste:) keyEquivalent:@"v"];
  [edit addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];

  auto* window = submenu(bar, @"Window");
  [window addItemWithTitle:@"Minimize"
                    action:@selector(performMiniaturize:)
             keyEquivalent:@"m"];
  [window addItemWithTitle:@"Close" action:@selector(performClose:) keyEquivalent:@"w"];
  NSApp.mainMenu = bar;
}

NSWindow* create_window() {
  constexpr editor::extent size;
  const auto area = NSMakeRect(0, 0, size.width, size.height);
  const auto style = NSWindowStyleMaskTitled | NSWindowStyleMaskClosable |
                     NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable;
  auto* window = [[NSWindow alloc] initWithContentRect:area
                                             styleMask:style
                                               backing:NSBackingStoreBuffered
                                                 defer:NO];
  window.title = @"KNF";
  window.releasedWhenClosed = NO;
  window.contentMinSize = NSMakeSize(editor::minimum.width, editor::minimum.height);
  [window center];
  return window;
}
} // namespace

@interface KNFApplication : NSObject <NSApplicationDelegate>
- (BOOL)openPatch:(const char*)file;
- (void)shutdown;
@end

@implementation KNFApplication {
  std::unique_ptr<knf::host::standalone::application> app;
  NSWindow* shell;
  NSTimer* timer;
}

- (BOOL)openPatch:(const char*)file {
  app = std::make_unique<knf::host::standalone::application>();
  if (!app->open(file)) {
    return NO;
  }
  shell = create_window();
  return app->attach(reinterpret_cast<uintptr_t>((__bridge void*)shell.contentView));
}

- (void)applicationDidFinishLaunching:(NSNotification*)notification {
  [shell makeKeyAndOrderFront:nil];
  if (@available(macOS 14.0, *)) {
    [NSApp activate];
  } else {
    [NSApp activateIgnoringOtherApps:YES];
  }
  timer = [NSTimer scheduledTimerWithTimeInterval:2
                                           target:self
                                         selector:@selector(checkDevices:)
                                         userInfo:nil
                                          repeats:YES];
}

- (void)checkDevices:(NSTimer*)sender {
  app->check();
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication*)sender {
  return YES;
}

- (void)shutdown {
  [timer invalidate];
  timer = nil;
  app.reset();
}

- (void)applicationWillTerminate:(NSNotification*)notification {
  [self shutdown];
}

@end

int main(int argc, char** argv) try {
  @autoreleasepool {
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
    if (NSImage* icon = [NSImage imageNamed:@"KNF.icns"]) {
      NSApp.applicationIconImage = icon;
    }
    install_menus();
    auto* delegate = [KNFApplication new];
    NSApp.delegate = delegate;
    const char* patch = argc > 1 && argv[1][0] != '-' ? argv[1] : "";
    if (![delegate openPatch:patch]) {
      std::fputs("KNF could not open the patch or editor.\n", stderr);
      return 1;
    }
    [NSApp run];
    [delegate shutdown];
  }
  return 0;
} catch (const std::exception& error) {

  std::fprintf(stderr, "KNF: %s\n", error.what());
  return 1;
}
