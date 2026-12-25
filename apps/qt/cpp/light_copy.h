// A heavy picture's light copy (`src/light_copy.rs`).
#pragma once

#include "rust/cxx.h"
#include <cstdint>
#include <memory>
#include <string>

std::uint64_t picture_size(rust::Slice<const std::uint8_t> picture);
std::unique_ptr<std::string> webp_of(rust::Slice<const std::uint8_t> picture, std::int32_t longest_side, std::int32_t quality);
