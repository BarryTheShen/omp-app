//! A named time zone's clock (`cpp/zone.cpp`): the window's own JavaScript knows only this computer's.

#[cxx_qt::bridge]
mod ffi {
    unsafe extern "C++" {
        include!("zone.h");

        /// How many minutes the clock of `zone` (`America/Chicago`) is ahead of UTC now; NaN for one not known here.
        fn zone_minutes(zone: &str) -> f64;
    }
}

pub use ffi::zone_minutes;
