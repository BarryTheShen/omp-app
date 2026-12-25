//! A heavy picture's light copy, as the web makes it (`apps/ui/src/chat/attachments.ts` `lightCopy`): a WebP that looks
//! the same, written by Qt (`cpp/light_copy.cpp`).

use omp_core::pictures::{bytes_of, Picture};
use omp_core::pictures_ahead::{COPY_LONGEST_SIDE, COPY_QUALITY};

#[cxx_qt::bridge]
mod ffi {
    unsafe extern "C++" {
        include!("light_copy.h");

        /// How wide (its high half) and high a picture is as it is drawn; 0 for one that cannot be. Any thread may ask.
        fn picture_size(picture: &[u8]) -> u64;

        /// The picture as a WebP of `quality` (to 100), its longer side at most `longest_side`; empty when it cannot be
        /// read or written so. Any thread may ask.
        fn webp_of(picture: &[u8], longest_side: i32, quality: i32) -> UniquePtr<CxxString>;
    }
}

/// How wide and high a picture is as it is drawn; None for one that cannot be. It reads the whole picture: not for the
/// window's thread.
pub fn picture_size(bytes: &[u8]) -> Option<(u32, u32)> {
    match ffi::picture_size(bytes) {
        0 => None,
        size => Some(((size >> 32) as u32, size as u32)),
    }
}

/// The copy of a picture (its base64) that goes in its place; None when that is not less than half as heavy. It takes a
/// while: not for the window's thread.
pub fn light_copy(data: &str) -> Option<Picture> {
    let bytes = bytes_of(data)?;
    let copy = ffi::webp_of(&bytes, COPY_LONGEST_SIDE, COPY_QUALITY);
    (!copy.is_empty() && copy.len() < bytes.len() / 2).then(|| Picture::new("image/webp", copy.as_bytes()))
}
