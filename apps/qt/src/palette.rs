//! The colour of links in Markdown text (`cpp/palette.cpp`): Qt's Markdown importer draws a link in the application
//! palette's Link colour (Qt's default is pure blue), so the window sets it to the theme's accent, as the web's
//! `.tr-md a` is. Text drawn after a change takes the new colour. Called on the Qt thread (a QML invokable's).

#[cxx_qt::bridge]
pub mod ffi {
    unsafe extern "C++" {
        include!("palette.h");

        /// Sets the application palette's Link and LinkVisited colours (`#rrggbb` or `#aarrggbb`); a colour Qt cannot
        /// read is ignored.
        fn set_link_colour(colour: &str);
    }
}
