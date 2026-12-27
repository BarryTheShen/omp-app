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
///
/// An equation inside a line of text (`display` false, `x_height` the text's x-height in pixels, above 0) is padded above
/// or below so that Qt, which sets an inline image `vertical-align: middle` with its baseline `(height + x-height / 2) / 2`
/// below its top (`QTextDocumentLayout`, `AlignMiddle`), puts the equation's baseline on the text's, as KaTeX's sits in
/// a browser. Without it a formula with parts below its baseline sat low, and a period after it looked raised.
pub fn equation(tex: &str, display: bool, color: &str, px: f64, x_height: f64) -> Option<Equation> {
    if asks_too_much(tex) {
        return None;
    }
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
    let (width, height, baseline) = (list.width * em, (list.height + list.depth) * em, list.height * em);
    let (top, bottom) = if display || x_height <= 0.0 {
        (0.0, 0.0)
    } else {
        let qt_baseline = (height + x_height / 2.0) / 2.0;
        if baseline > qt_baseline { (0.0, 2.0 * baseline - height - x_height / 2.0) } else { (height + x_height / 2.0 - 2.0 * baseline, 0.0) }
    };
    let svg = if top > 0.0 || bottom > 0.0 { padded(&svg, width, height, top, bottom) } else { svg };
    let url = format!("data:image/svg+xml;base64,{}", base64::engine::general_purpose::STANDARD.encode(svg));
    Some(Equation { url, width, height: height + top + bottom, baseline: baseline + top })
}

/// Whether a formula asks for more columns than any has. The typesetter makes as many as the number of an `alignat` or an
/// `alignedat` says, whatever its rows hold: one of eight digits took all the memory there is, again each time its chat
/// was opened. A formula that names commands of its own could write the number, or the environment's name, with one.
fn asks_too_much(tex: &str) -> bool {
    const NAMES: [&str; 7] = [r"\def", r"\gdef", r"\edef", r"\xdef", r"\let", "newcommand", "providecommand"];
    let mut begins = tex.match_indices(r"\begin").peekable();
    if begins.peek().is_some() && NAMES.iter().any(|name| tex.contains(name)) {
        return true;
    }
    begins.any(|(at, begin)| {
        let Some(named) = tex[at + begin.len()..].trim_start().strip_prefix('{') else { return false };
        let Some((name, rest)) = named.split_once('}') else { return false };
        if !matches!(name.trim().trim_end_matches('*'), "alignat" | "alignedat") {
            return false;
        }
        let rest = rest.trim_start();
        // `alignedat` may say first where it stands on the line: `[t]`.
        let rest = rest.strip_prefix('[').and_then(|place| place.split_once(']')).map_or(rest, |(_, after)| after.trim_start());
        let number = match rest.strip_prefix('{') {
            Some(braced) => braced.split_once('}').map_or("", |(number, _)| number.trim()),
            None => rest.get(..1).unwrap_or(""),
        };
        !matches!(number.len(), 1 | 2) || !number.bytes().all(|digit| digit.is_ascii_digit())
    })
}

/// RaTeX's SVG (`<svg … viewBox="0 0 w h" width="…pt" height="…pt">body</svg>`, no padding) with `top` and `bottom`
/// pixels of room added.
fn padded(svg: &str, width: f64, height: f64, top: f64, bottom: f64) -> String {
    let body = svg.find('>').and_then(|open| svg.strip_suffix("</svg>").map(|rest| &rest[open + 1..])).unwrap_or("");
    let total = height + top + bottom;
    format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 {} {width} {total}" width="{width}pt" height="{total}pt">{body}</svg>"#,
        -top
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn typesets_a_fraction_taller_in_display_style() {
        let inline = equation(r"\frac{1}{3}", false, "#ededed", 14.0, 0.0).unwrap();
        let display = equation(r"\frac{1}{3}", true, "#ededed", 14.0, 0.0).unwrap();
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
    fn a_formula_that_asks_for_a_million_columns_stays_as_it_is_written() {
        for tex in [
            r"\begin{alignat}{99999999}x\end{alignat}",
            r"\begin {alignat*} {999} x \end{alignat*}",
            r"\begin{alignedat}[t]{9999999}x\end{alignedat}",
            r"\def\n{9999999}\begin{alignat}{\n}x\end{alignat}",
            r"\def\e{alignat}\begin{\e}{9999999}x\end{\e}",
            r"\newcommand{\n}{9999999}\begin{alignat}{\n}x\end{alignat}",
        ] {
            let began = std::time::Instant::now();
            assert!(equation(tex, true, "#ededed", 14.0, 0.0).is_none(), "{tex}");
            assert!(began.elapsed().as_millis() < 50, "{tex}");
        }
        for tex in [
            r"\begin{alignat}{2} x &= 1 & y &= 2 \end{alignat}",
            r"\begin{alignedat}{12} x &= 1 \end{alignedat}",
            r"\begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix}",
            r"\def\half{\frac{1}{2}} \half + \half",
        ] {
            assert!(equation(tex, true, "#ededed", 14.0, 0.0).is_some(), "{tex}");
        }
    }

    #[test]
    fn an_inline_equation_is_padded_so_qt_sets_its_baseline_on_the_texts() {
        let x_height = 7.5;
        // One that reaches far below its baseline (padded above) and one with nothing below it (padded below).
        for tex in [r"\operatorname{Var}(\hat\theta)=\sigma^2/n", r"x^2", r"\sum_{i=1}^{n} x_i"] {
            let bare = equation(tex, false, "#ededed", 14.0, 0.0).unwrap();
            let set = equation(tex, false, "#ededed", 14.0, x_height).unwrap();
            assert!(set.height >= bare.height && set.width == bare.width, "{tex}");
            assert!(((set.height + x_height / 2.0) / 2.0 - set.baseline).abs() < 1e-9, "{tex}");
            let svg = String::from_utf8(
                base64::engine::general_purpose::STANDARD.decode(set.url.trim_start_matches("data:image/svg+xml;base64,")).unwrap(),
            )
            .unwrap();
            assert!(svg.starts_with("<svg ") && svg.ends_with("</svg>") && svg.contains("<path"), "{tex}");
        }
        let display = equation(r"x^2", true, "#ededed", 14.0, x_height).unwrap();
        assert_eq!(display, equation(r"x^2", true, "#ededed", 14.0, 0.0).unwrap());
    }

    #[test]
    fn bad_tex_gives_none() {
        assert!(equation(r"\frac{1}{", false, "#ededed", 14.0, 0.0).is_none());
    }
}
