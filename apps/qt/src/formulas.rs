//! The pictures of formulas in a rich text (`cpp/formulas.cpp`): drawn on the window's thread and handed to the text before
//! it is shown (`qml/CodeChips.qml`). Left to Qt, a `data:` picture was first asked for while the text was being drawn, on
//! the drawing thread, where Qt then made its picture loader ("QObject: Cannot create children for a parent that is in a
//! different thread"), and an empty page's icon stood where the formula goes until the picture came.

#[cxx_qt::bridge]
pub mod ffi {
    unsafe extern "C++" {
        include!("formulas.h");

        /// Draws every formula in `text` (a `QQuickTextDocument`); nothing for anything else.
        unsafe fn draw_formulas(text: *mut QObject);
    }

    extern "RustQt" {
        #[qobject]
        #[qml_element]
        #[qml_singleton]
        type Formulas = super::FormulasRust;

        /// Draws every formula in `text` (a `TextEdit`'s `textDocument`), after its words were set.
        #[qinvokable]
        unsafe fn draw(self: &Formulas, text: *mut QObject);
    }
}

#[derive(Default)]
pub struct FormulasRust;

impl ffi::Formulas {
    /// # Safety
    /// `text` is an object QML holds during the call, or null.
    pub unsafe fn draw(&self, text: *mut cxx_qt::QObject) {
        unsafe { ffi::draw_formulas(text) }
    }
}
