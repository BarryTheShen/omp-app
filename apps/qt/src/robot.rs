//! The tests' eyes (`cpp/robot.cpp`, `tests/app`): started with `OMP_DESKTOP_ROBOT=<path>` in its environment, the app
//! answers on that socket what its windows show. It only reads; without the variable there is no socket.

#[cxx_qt::bridge]
mod ffi {
    unsafe extern "C++" {
        include!("robot.h");

        /// Answers what is on screen at the socket `path`; after the application is made.
        fn install_robot(path: &str);
    }
}

pub fn install() {
    if let Some(path) = std::env::var_os("OMP_DESKTOP_ROBOT") {
        ffi::install_robot(&path.to_string_lossy());
    }
}
