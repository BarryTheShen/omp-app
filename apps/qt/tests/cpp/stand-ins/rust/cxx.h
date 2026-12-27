// As much of cxx's header as the look for what does not fit names (`cpp/misfits.cpp`), for its test without Rust.
#pragma once

#include <cstddef>

namespace rust {

class Str
{
public:
    Str(const char *, std::size_t) {}
};

template <typename Signature>
class Fn;

template <typename Return, typename... Args>
class Fn<Return(Args...)>
{
public:
    Return operator()(Args...) const { return Return(); }
};

} // namespace rust
