//! Equations in replies as the web's transcript typesets them with KaTeX (`transcript/math.ts`): RaTeX parses and lays
//! out the LaTeX the KaTeX way and writes it as an SVG whose glyphs are outlines (its embedded KaTeX fonts), which Qt
//! draws as an image. `$…$` is set in text style, `$$…$$` in display style, as KaTeX's `displayMode`.

use base64::Engine;
use ratex_layout::{layout, to_display_list, LayoutOptions};
use ratex_svg::{render_to_svg_with_color_syntax, SvgColorSyntax, SvgOptions};
use ratex_types::{Color, MathStyle};

/// An equation drawn: its SVG as a `data:` address, its size in pixels, and how far its baseline is from its top.
#[derive(Debug, Clone, PartialEq)]
pub struct Equation {
    pub url: String,
    pub width: f64,
    pub height: f64,
    pub baseline: f64,
}

/// The web's KaTeX size: 1.21 of the text's (`.katex { font-size: 1.21em }`).
pub const KATEX_SCALE: f64 = 1.21;

/// `tex` typeset at `px` (the text's size; KaTeX's 1.21 is applied here) in `color` (`#rrggbb`); none when it does not
/// parse (the reply then shows the source, as the web's `throwOnError: false` does).
pub fn equation(tex: &str, display: bool, color: &str, px: f64) -> Option<Equation> {
    let nodes = ratex_parser::parser::parse(tex).ok()?;
    let color = Color::from_hex(color).unwrap_or(Color::BLACK);
    let options = LayoutOptions::default()
        .with_style(if display { MathStyle::Display } else { MathStyle::Text })
        .with_color(color);
    let list = to_display_list(&layout(&nodes, &options));
    let em = px * KATEX_SCALE;
    let svg_options = SvgOptions { font_size: em, padding: 0.0, embed_glyphs: true, ..SvgOptions::default() };
    // `rgb(…)` with an opacity: Qt's SVG (Tiny 1.2) reads no `rgba(…)`, and drew every glyph black with it.
    let svg = render_to_svg_with_color_syntax(&list, &svg_options, SvgColorSyntax::Rgb);
    let url = format!("data:image/svg+xml;base64,{}", base64::engine::general_purpose::STANDARD.encode(svg));
    Some(Equation { url, width: list.width * em, height: (list.height + list.depth) * em, baseline: list.height * em })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn typesets_a_fraction_taller_in_display_style() {
        let inline = equation(r"\frac{1}{3}", false, "#ededed", 14.0).unwrap();
        let display = equation(r"\frac{1}{3}", true, "#ededed", 14.0).unwrap();
        assert!(inline.url.starts_with("data:image/svg+xml;base64,"));
        assert!(display.height > inline.height);
        assert!(inline.baseline > 0.0 && inline.baseline < inline.height);
        let svg = String::from_utf8(
            base64::engine::general_purpose::STANDARD.decode(inline.url.trim_start_matches("data:image/svg+xml;base64,")).unwrap(),
        )
        .unwrap();
        // Outlines, not text that needs KaTeX's fonts installed, in the colour asked for as `rgb(…)` (Qt reads no `rgba`).
        assert!(svg.contains("<path") && !svg.contains("<text"));
        assert!(svg.contains("rgb(237,237,237)") && !svg.contains("rgba("), "{svg}");
    }

    #[test]
    fn bad_tex_gives_none() {
        assert!(equation(r"\frac{1}{", false, "#ededed", 14.0).is_none());
    }
}
