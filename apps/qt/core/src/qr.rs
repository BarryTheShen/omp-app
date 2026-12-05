//! A pairing link's QR code (Settings → App → Devices), as the web's `Qr.tsx` makes it with `uqr`: error correction M.
//! QML draws the modules, with the quiet zone around them.

use qrcode::{Color, EcLevel, QrCode};

/// The code's rows, top to bottom, a dark module as `1` and a light one as `0`, without the quiet zone; none when the
/// text is too long for a code.
pub fn rows(text: &str) -> Option<Vec<String>> {
    let code = QrCode::with_error_correction_level(text.as_bytes(), EcLevel::M).ok()?;
    let width = code.width();
    let colors = code.to_colors();
    Some(
        colors
            .chunks(width)
            .map(|row| row.iter().map(|color| if *color == Color::Dark { '1' } else { '0' }).collect())
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pairing_link_becomes_a_square_code_with_its_three_finder_marks() {
        let rows = rows("https://omp.example.com/#pair=ABCD1234").unwrap();
        let width = rows.len();
        // A version's width: 21 modules, 4 more for each version after the first.
        assert_eq!((width - 21) % 4, 0);
        assert!(rows.iter().all(|row| row.len() == width));
        // The finder marks at three corners: a ring of seven, a light ring, a dark three-by-three centre.
        for (top, left) in [(0, 0), (0, width - 7), (width - 7, 0)] {
            assert_eq!(&rows[top][left..left + 7], "1111111");
            assert_eq!(&rows[top + 1][left..left + 7], "1000001");
            assert_eq!(&rows[top + 3][left..left + 7], "1011101");
            assert_eq!(&rows[top + 6][left..left + 7], "1111111");
        }
        // The fourth corner has none.
        assert_ne!(&rows[width - 7][width - 7..], "1111111");
    }

    #[test]
    fn text_past_what_a_code_holds_makes_none() {
        assert!(rows(&"x".repeat(3000)).is_none());
    }
}
