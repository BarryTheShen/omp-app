// The clipboard as the message box reads it on a paste (`src/clipboard.rs`).
#pragma once

#include "rust/cxx.h"
#include <memory>
#include <string>

std::unique_ptr<std::string> clipboard_picture(rust::String &mime);
rust::String clipboard_uri_list();
rust::String clipboard_text();
void clipboard_set_text(rust::Str text);
