#include "host/standalone/input.hpp"

#include <algorithm>

namespace knf::host::standalone {
namespace {
void callback(double, std::vector<unsigned char>* message, void* context) noexcept {
  static_cast<midi_queue*>(context)->send(*message);
}
} // namespace

midi_input::~midi_input() {
  close();
}

void midi_input::close() noexcept {
  port.reset();
  if (connected) {
    connected = false;
    destination.unplug();
  }
}

std::vector<std::string> midi_input::scan() try {
  if (!port) {
    port = std::make_unique<rt::midi::RtMidiIn>(rt::midi::RtMidi::UNSPECIFIED, "KNF");
    port->setCallback(callback, &destination);
  }

  const auto count = port->getPortCount();
  std::vector<std::string> names;
  for (unsigned i = 0; i < count; ++i) {
    names.push_back(port->getPortName(i));
  }
  return names;
} catch (const rt::midi::RtMidiError&) {

  close();
  return {};
}

unsigned midi_input::match(const std::vector<std::string>& names) const {
  unsigned seen = 0;
  for (unsigned i = 0; i < names.size(); ++i) {
    if (!selection.empty() && names[i] == selection && seen++ == occurrence) {
      return i + 1;
    }
  }
  return 0;
}

port_list midi_input::inputs() {
  available = scan();
  port_list list{{"Off"}, match(available)};
  list.names.insert(list.names.end(), available.begin(), available.end());
  return list;
}

bool midi_input::choose(unsigned index) {
  if (index > available.size()) {
    return false;
  }
  close();
  if (!index) {
    selection.clear();
    return true;
  }
  const auto selected = available.begin() + index - 1;
  selection = *selected;
  occurrence = unsigned(std::count(available.begin(), selected, selection));
  check();
  return online();
}

void midi_input::check() try {
  if (selection.empty()) {
    return;
  }
  if (connected && !port->isPortOpen()) {
    close();
  }
  // a hotplug can change every port number. never open whatever happened to
  // move into the previous slot.
  const auto index = match(scan());
  if (!index) {
    close();
  } else if (!online()) {
    port->openPort(index - 1, "KNF");
    connected = port->isPortOpen();
  }
} catch (const rt::midi::RtMidiError&) {

  close();
}
} // namespace knf::host::standalone
