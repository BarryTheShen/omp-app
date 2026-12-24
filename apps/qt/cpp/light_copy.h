// A heavy picture's light copy (`src/light_copy.rs`).
#pragma once

#include "rust/cxx.h"
#include <cstdint>

rust::Vec<std::uint8_t> webp_of(rust::Slice<const std::uint8_t> picture, std::int32_t longest_side, std::int32_t quality);
