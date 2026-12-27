#include <cstdlib>
#include <new>

// this reactor has no file descriptors or exception handlers. failing a
// preparation must trap locally instead of linking the runtime's stderr path.
void* operator new(std::size_t size) {
  if (auto* memory = std::malloc(size ? size : 1)) {
    return memory;
  }
  __builtin_trap();
}

void* operator new[](std::size_t size) {
  return ::operator new(size);
}

void operator delete(void* memory) noexcept {
  std::free(memory);
}

void operator delete[](void* memory) noexcept {
  std::free(memory);
}

void operator delete(void* memory, std::size_t) noexcept {
  std::free(memory);
}

void operator delete[](void* memory, std::size_t) noexcept {
  std::free(memory);
}
