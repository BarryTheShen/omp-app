//! The screen's own rate for the Linux window. WebKitGTK draws a page near 60 times a second and leaves the rest of a faster
//! screen's pictures out: every second one at 120 Hz, so a chat scrolls less smoothly than in a browser beside it. Its
//! feature `PreferPageRenderingUpdatesNear60FPS` says so; off, a page is drawn as often as its screen shows one.

use std::ffi::{c_char, c_int, c_void, CStr};
use tauri::WebviewWindow;
use webkit2gtk::ffi::WebKitSettings;
use webkit2gtk::glib::translate::ToGlibPtr;
use webkit2gtk::WebViewExt;

const NEAR_60: &CStr = c"PreferPageRenderingUpdatesNear60FPS";

/// WebKitGTK's calls for its features, which it has since 2.42. They are looked up in the library that runs: with them
/// linked in, the window would not start beside an older one.
struct Features {
    all: unsafe extern "C" fn() -> *mut c_void,
    count: unsafe extern "C" fn(*mut c_void) -> usize,
    at: unsafe extern "C" fn(*mut c_void, usize) -> *mut c_void,
    free: unsafe extern "C" fn(*mut c_void),
    name: unsafe extern "C" fn(*mut c_void) -> *const c_char,
    set: unsafe extern "C" fn(*mut WebKitSettings, *mut c_void, c_int),
}

impl Features {
    /// None beside a WebKitGTK without them.
    fn find() -> Option<Self> {
        // SAFETY: each name is a function of WebKitGTK's public interface (WebKitFeature.h, WebKitSettings.h), with the
        // arguments written above.
        unsafe {
            Some(Self {
                all: call(c"webkit_settings_get_all_features")?,
                count: call(c"webkit_feature_list_get_length")?,
                at: call(c"webkit_feature_list_get")?,
                free: call(c"webkit_feature_list_unref")?,
                name: call(c"webkit_feature_get_identifier")?,
                set: call(c"webkit_settings_set_feature_enabled")?,
            })
        }
    }

    /// Runs `with` on the feature called `wanted`; false when this WebKitGTK does not know it.
    fn on(&self, wanted: &CStr, with: impl FnOnce(*mut c_void)) -> bool {
        // SAFETY: the list is this function's own until `free`, and the features in it live as long as it does.
        unsafe {
            let list = (self.all)();
            let found = (0..(self.count)(list))
                .map(|index| (self.at)(list, index))
                .find(|feature| CStr::from_ptr((self.name)(*feature)) == wanted);
            if let Some(feature) = found {
                with(feature);
            }
            (self.free)(list);
            found.is_some()
        }
    }
}

/// The function called `name` in the libraries this program has loaded.
///
/// # Safety
///
/// `F` is the pointer type of that function.
unsafe fn call<F: Copy>(name: &CStr) -> Option<F> {
    let at = libc::dlsym(libc::RTLD_DEFAULT, name.as_ptr());
    (!at.is_null()).then(|| std::mem::transmute_copy(&at))
}

/// Has the pages that open in `window` from now on drawn at the rate of the screen they are on; the one it shows keeps
/// its own. Beside an older WebKitGTK they are drawn as they were.
pub fn follow_screen(window: &WebviewWindow) {
    let asked = window.with_webview(|webview| {
        let (Some(features), Some(settings)) =
            (Features::find(), WebViewExt::settings(&webview.inner()))
        else {
            return;
        };
        let settings: *mut WebKitSettings = settings.to_glib_none().0;
        // SAFETY: both are alive, and the call keeps neither.
        features.on(NEAR_60, |feature| unsafe {
            (features.set)(settings, feature, 0)
        });
    });
    if let Err(error) = asked {
        eprintln!("omp app: the window cannot be drawn at the screen's rate: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Another name for it, or none, would leave the window at 60 pictures a second without a word.
    #[test]
    fn this_webkit_knows_the_feature_by_its_name() {
        // SAFETY: reads a number. Called for its library too, which the tests' program would be linked without.
        let minor = unsafe { webkit2gtk::ffi::webkit_get_minor_version() };
        let features = Features::find().unwrap_or_else(|| panic!("none in WebKitGTK 2.{minor}"));
        assert!(features.on(NEAR_60, |feature| assert!(!feature.is_null())));
        assert!(!features.on(c"NoSuchFeature", |_| panic!("found one that is none")));
    }
}
