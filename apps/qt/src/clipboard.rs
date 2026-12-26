//! The clipboard as the message box reads it on a paste (Qt's `QClipboard`, `cpp/clipboard.cpp`): QML gives a paste
//! only its text, and the web box also takes a copied picture and the files a file manager copied (#2833). Called on
//! the Qt thread (a QML invokable's).

#[cxx_qt::bridge]
pub mod ffi {
    unsafe extern "C++" {
        include!("clipboard.h");

        /// The copied picture's bytes in a type omp's models read (its own PNG, JPEG, GIF or WebP, else the image as
        /// PNG), its type in `mime`; empty when no picture was copied.
        fn clipboard_picture(mime: &mut String) -> UniquePtr<CxxString>;

        /// The copied `text/uri-list` (a file manager's copied files), empty for none.
        fn clipboard_uri_list() -> String;

        /// The copied text, empty for none.
        fn clipboard_text() -> String;
        /// Sets the clipboard's text for Recent recordings' Copy action.
        fn clipboard_set_text(text: &str);
    }
}
