#include "host/wasm/memory.hpp"

#include <cstdint>

#include <cstdlib>
#include <malloc.h>
#include <new>

namespace {
std::size_t active{};
extern "C" unsigned char __heap_base;
} // namespace

// this reactor has no file descriptors or exception handlers. failing a
// preparation must trap locally instead of linking the runtime's stderr path.
void* operator new(std::size_t size) {
  if (auto* memory = std::malloc(size ? size : 1)) {
    active += malloc_usable_size(memory);
    return memory;
  }
  __builtin_trap();
}

void* operator new[](std::size_t size) {
  return ::operator new(size);
}

void operator delete(void* memory) noexcept {
  if (memory) {
    active -= malloc_usable_size(memory);
    std::free(memory);
  }
}

void operator delete[](void* memory) noexcept {
  ::operator delete(memory);
}

void operator delete(void* memory, std::size_t) noexcept {
  ::operator delete(memory);
}

void operator delete[](void* memory, std::size_t) noexcept {
  ::operator delete(memory);
}

namespace knf::host {

void reserve_pages(std::size_t bytes) {
  const auto total = __builtin_wasm_memory_size(0) * 65536;
  const auto heap = total - std::uintptr_t(&__heap_base);
  if (active + bytes > heap) {
    // let the allocator grow once without touching the entire region.
    // fragmentation is allowed since frames end up in separate allocations.
    auto* pages = ::operator new(bytes);
    ::operator delete(pages);
  }
}

} // namespace knf::host
