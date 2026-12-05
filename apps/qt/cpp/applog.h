// The app's own log (`src/applog.rs`): every message Qt and QML give, kept in a file as well as shown on stderr.
#pragma once

#include "rust/cxx.h"

void install_app_log(rust::Str path);
