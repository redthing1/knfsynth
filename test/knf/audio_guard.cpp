#include "check.hpp"

#include <new>

bool in_audio_callback = false;

// a single-threaded probe. trap allocations and destruction while the engine runs.
void* operator new(std::size_t size) {
  CHECK(!in_audio_callback);
  auto* memory = std::malloc(size ? size : 1);
  if (!memory) {
    throw std::bad_alloc();
  }
  return memory;
}

void* operator new[](std::size_t size) {
  return ::operator new(size);
}

void operator delete(void* p) noexcept {
  CHECK(!in_audio_callback);
  std::free(p);
}

void operator delete[](void* p) noexcept {
  ::operator delete(p);
}

void operator delete(void* p, std::size_t) noexcept {
  ::operator delete(p);
}

void operator delete[](void* p, std::size_t) noexcept {
  ::operator delete(p);
}
