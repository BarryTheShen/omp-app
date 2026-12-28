//! What the person waits for, built in parts (`cpp/pace.cpp`). Left to Qt, a part of the window made between frames
//! (`Loader { asynchronous: true }`) gets a third of each frame, and takes three times as long as its work; made at once,
//! it holds the window still for all of it (0.8 s for a thread's entry with a long table).

#[cxx_qt::bridge]
pub mod ffi {
    unsafe extern "C++" {
        include!("cxx-qt-lib/qqmlapplicationengine.h");
        type QQmlApplicationEngine = cxx_qt_lib::QQmlApplicationEngine;
        include!("cxx-qt-lib/qstring.h");
        type QString = cxx_qt_lib::QString;
        include!("pace.h");

        /// Builds what `item`'s engine still has to make, for `ms` milliseconds or until all of it is made.
        unsafe fn build_for(item: *mut QObject, ms: i32);

        /// How long `item` may build in this turn of the event loop, of `ms` ms; 0: in a later one.
        unsafe fn room_for(item: *mut QObject, ms: i32) -> i32;

        /// Has every layout in `item` take its size at once.
        unsafe fn settle_sizes(item: *mut QObject);

        /// Loads a font file of the app's (`qml/fonts`, without its ending), once; no text is told.
        fn add_face(file: &QString);

        /// Puts `more` at the end of `text` (a `TextEdit`'s `textDocument`), as no change that can be undone. What is typed
        /// before `all` of it is in waits, and comes then.
        unsafe fn add_text(text: *mut QObject, more: &QString, all: bool);

        /// Has a `SyntaxHighlighter` let go of the lines that leave its text.
        unsafe fn hold_colours(colours: *mut QObject);

        /// Each line's number in `text` (a `TextEdit`'s `textDocument`), as many lines down as its words take.
        unsafe fn line_numbers(text: *const QObject, from: f64, to: f64) -> QString;

        /// Before any thread starts: memory let go goes back to the system.
        fn keep_little();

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

        /// How many of `ms` milliseconds are left for `item` to build in, as this turn of the event loop goes: what else
        /// was built, taken down or drawn in it counts. 0: none, it asks again in the next turn, and has it before the
        /// others then. A chat and the thread beside it each built for 40 ms in one turn, and what both replaced was
        /// taken down in it too: 0.2 s.
        #[qinvokable]
        unsafe fn room(self: &Pace, item: *mut QObject, ms: i32) -> i32;

        /// Gives a row just made its height. A layout takes its size once a frame, as the window is drawn: a row put in a
        /// list before that was as tall as its padding, and pushed what was on the screen down once it had its height.
        #[qinvokable]
        unsafe fn settle(self: &Pace, item: *mut QObject);

        /// The look shown last on this computer (`omp_core::kept::shown_look`), as JSON; empty for none. `Theme` begins with it.
        #[qinvokable]
        #[cxx_name = "keptLook"]
        fn kept_look(self: &Pace) -> QString;

        /// Loads a font file of the app's (`qml/fonts`, without its ending), once. A `FontLoader` has every text of the app laid
        /// out again with each file.
        #[qinvokable]
        #[cxx_name = "addFace"]
        fn add_face_of(self: &Pace, file: &QString);

        /// Puts more words at the end of a text (`text`: its `textDocument`), as no change that can be undone. What is typed
        /// before `all` of them are in waits, and comes then.
        #[qinvokable]
        #[cxx_name = "addText"]
        unsafe fn add_text_to(self: &Pace, text: *mut QObject, more: &QString, all: bool);

        /// Has a `SyntaxHighlighter` let go of the lines that leave its text, as each one that is made has to.
        #[qinvokable]
        #[cxx_name = "holdColours"]
        unsafe fn hold_colours_of(self: &Pace, colours: *mut QObject);

        /// The numbers beside a text's lines (`text`: its `textDocument`) that stand `from` one height in it `to` another, with
        /// an empty line for each further one a long line goes on in; before them, on a line of its own, where they begin.
        #[qinvokable]
        unsafe fn numbers(self: &Pace, text: *mut QObject, from: f64, to: f64) -> QString;
    }
}

#[derive(Default)]
pub struct PaceRust;

impl ffi::Pace {
    pub fn add_face_of(&self, file: &cxx_qt_lib::QString) {
        ffi::add_face(file)
    }

    /// # Safety
    /// `item` is an object QML holds during the call, or null.
    pub unsafe fn build(&self, item: *mut cxx_qt::QObject, ms: i32) {
        unsafe { ffi::build_for(item, ms) }
    }

    /// # Safety
    /// As for `build`.
    pub unsafe fn room(&self, item: *mut cxx_qt::QObject, ms: i32) -> i32 {
        unsafe { ffi::room_for(item, ms) }
    }

    /// # Safety
    /// As for `build`.
    pub unsafe fn settle(&self, item: *mut cxx_qt::QObject) {
        unsafe { ffi::settle_sizes(item) }
    }

    pub fn kept_look(&self) -> cxx_qt_lib::QString {
        let look = omp_core::kept::state_file(omp_core::kept::LOOK).and_then(|path| omp_core::kept::shown_look(&path));
        cxx_qt_lib::QString::from(look.map(|look| look.to_string()).unwrap_or_default().as_str())
    }

    /// # Safety
    /// As for `build`.
    pub unsafe fn hold_colours_of(&self, colours: *mut cxx_qt::QObject) {
        unsafe { ffi::hold_colours(colours) }
    }

    /// # Safety
    /// As for `build`.
    pub unsafe fn add_text_to(&self, text: *mut cxx_qt::QObject, more: &cxx_qt_lib::QString, all: bool) {
        unsafe { ffi::add_text(text, more, all) }
    }

    /// # Safety
    /// As for `build`.
    pub unsafe fn numbers(&self, text: *mut cxx_qt::QObject, from: f64, to: f64) -> cxx_qt_lib::QString {
        unsafe { ffi::line_numbers(text, from, to) }
    }
}
