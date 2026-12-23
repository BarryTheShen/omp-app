//! What the person waits for, built in parts (`cpp/pace.cpp`). Left to Qt, a part of the window made between frames
//! (`Loader { asynchronous: true }`) gets a third of each frame, and takes three times as long as its work; made at once,
//! it holds the window still for all of it (0.8 s for a thread's entry with a long table).

#[cxx_qt::bridge]
pub mod ffi {
    unsafe extern "C++" {
        include!("cxx-qt-lib/qqmlapplicationengine.h");
        type QQmlApplicationEngine = cxx_qt_lib::QQmlApplicationEngine;
        include!("pace.h");

        /// Builds what `item`'s engine still has to make, for `ms` milliseconds or until all of it is made.
        unsafe fn build_for(item: *mut QObject, ms: i32);

        /// Has every layout in `item` take its size at once.
        unsafe fn settle_sizes(item: *mut QObject);

        /// Before the window is loaded: the app's icons (`image://icons/…`), and no looking for other versions of files.
        fn prepare_engine(engine: Pin<&mut QQmlApplicationEngine>);
    }

    extern "RustQt" {
        #[qobject]
        #[qml_element]
        #[qml_singleton]
        type Pace = super::PaceRust;

        /// Builds what waits to be made, the newest first, for `ms` milliseconds or until all of it is made. Called from a
        /// timer, never while something is being made.
        #[qinvokable]
        unsafe fn build(self: &Pace, item: *mut QObject, ms: i32);

        /// Gives a row just made its height. A layout takes its size once a frame, as the window is drawn: a row put in a
        /// list before that was as tall as its padding, and pushed what was on the screen down once it had its height.
        #[qinvokable]
        unsafe fn settle(self: &Pace, item: *mut QObject);
    }
}

#[derive(Default)]
pub struct PaceRust;

impl ffi::Pace {
    /// # Safety
    /// `item` is an object QML holds during the call, or null.
    pub unsafe fn build(&self, item: *mut cxx_qt::QObject, ms: i32) {
        unsafe { ffi::build_for(item, ms) }
    }

    /// # Safety
    /// As for `build`.
    pub unsafe fn settle(&self, item: *mut cxx_qt::QObject) {
        unsafe { ffi::settle_sizes(item) }
    }
}
