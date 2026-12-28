#pragma once

#include "rust/cxx.h"

// The tests' eyes (`tests/app`): what the windows show, answered on the socket at `path`; after the QGuiApplication exists.
void install_robot(rust::Str path);
