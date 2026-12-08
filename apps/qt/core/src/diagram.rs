//! Diagrams and SVG figures in replies, drawn as images as equations are (`math.rs`): Mermaid laid out and written as
//! SVG in Rust (`mermaid-rs-renderer`, no browser) in the theme's colours, and any SVG (a reply's own, the chart under a
//! table) as a `data:` address Qt's image reads. The web draws the same diagrams with Mermaid's own code
//! (`apps/ui/src/visuals`); the layouts are close, not the same.

use base64::Engine;
use mermaid_rs_renderer::{render_with_options, RenderOptions, Theme};

/// The longest diagram source drawn; a longer one shows its source.
pub const DIAGRAM_MAX: usize = 100_000;

/// The theme's colours a diagram takes (`#rrggbb`; Qt's SVG reads no `rgba(…)`).
#[derive(Debug, Clone)]
pub struct DiagramColors {
    pub dark: bool,
    pub background: String,
    pub surface: String,
    pub text: String,
    pub muted: String,
    pub border: String,
    pub font: String,
}

/// A figure drawn: its SVG as a `data:` address and its size in pixels.
#[derive(Debug, Clone, PartialEq)]
pub struct Figure {
    pub url: String,
    pub width: f64,
    pub height: f64,
}

/// An SVG as an image address.
pub fn svg_url(svg: &str) -> String {
    format!("data:image/svg+xml;base64,{}", base64::engine::general_purpose::STANDARD.encode(svg))
}

/// The size an SVG's root gives (`width`/`height`, else its `viewBox`), in pixels.
pub fn svg_size(svg: &str) -> Option<(f64, f64)> {
    let start = svg.find("<svg")?;
    let end = start + svg[start..].find('>')?;
    let tag = &svg[start..end];
    let attribute = |name: &str| -> Option<&str> {
        let key = format!(" {name}=\"");
        let at = tag.find(&key)? + key.len();
        Some(&tag[at..at + tag[at..].find('"')?])
    };
    let number = |text: &str| text.trim().trim_end_matches("px").parse::<f64>().ok().filter(|n| *n > 0.0);
    if let (Some(width), Some(height)) = (attribute("width").and_then(number), attribute("height").and_then(number)) {
        return Some((width, height));
    }
    let parts: Vec<f64> =
        attribute("viewBox")?.split(|c: char| c == ',' || c.is_whitespace()).filter_map(|p| p.parse().ok()).collect();
    match parts[..] {
        [_, _, width, height] if width > 0.0 && height > 0.0 => Some((width, height)),
        _ => None,
    }
}

/// A Mermaid diagram drawn in the theme's colours; none when it does not parse (the reply then says it could not be
/// drawn and offers the source, as the web does).
pub fn diagram(source: &str, colors: &DiagramColors) -> Option<Figure> {
    if source.len() > DIAGRAM_MAX {
        return None;
    }
    let mut theme = if colors.dark { Theme::dark() } else { Theme::modern() };
    theme.font_family = colors.font.clone();
    theme.primary_color = colors.surface.clone();
    theme.primary_text_color = colors.text.clone();
    theme.primary_border_color = colors.border.clone();
    theme.line_color = colors.muted.clone();
    theme.secondary_color = colors.surface.clone();
    theme.tertiary_color = colors.background.clone();
    theme.edge_label_background = colors.background.clone();
    theme.cluster_background = colors.background.clone();
    theme.cluster_border = colors.border.clone();
    theme.background = colors.background.clone();
    theme.text_color = colors.text.clone();
    theme.sequence_actor_fill = colors.surface.clone();
    theme.sequence_actor_border = colors.border.clone();
    theme.sequence_actor_line = colors.muted.clone();
    theme.sequence_note_fill = colors.surface.clone();
    theme.sequence_note_border = colors.border.clone();
    let options = RenderOptions { theme, ..RenderOptions::default() };
    // Model output is anyone's: a diagram the renderer cannot take must not end the app.
    let source = source.to_owned();
    let svg = std::panic::catch_unwind(move || render_with_options(&source, options)).ok()?.ok()?;
    let (width, height) = svg_size(&svg)?;
    Some(Figure { url: svg_url(&svg), width, height })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn colors() -> DiagramColors {
        DiagramColors {
            dark: true,
            background: "#161619".into(),
            surface: "#1d1d21".into(),
            text: "#ededed".into(),
            muted: "#8a8a92".into(),
            border: "#55555c".into(),
            font: "Inter".into(),
        }
    }

    #[test]
    fn draws_a_flowchart_in_the_themes_colours() {
        let drawn = diagram("flowchart TD\nA[Build] --> B{Tests pass?}\nB -->|yes| C[Release]", &colors()).unwrap();
        assert!(drawn.url.starts_with("data:image/svg+xml;base64,"));
        assert!(drawn.width > 50.0 && drawn.height > 50.0);
        let svg = String::from_utf8(
            base64::engine::general_purpose::STANDARD
                .decode(drawn.url.trim_start_matches("data:image/svg+xml;base64,"))
                .unwrap(),
        )
        .unwrap();
        assert!(svg.contains("Build") && svg.contains("#1d1d21"));
    }

    #[test]
    fn a_diagram_that_does_not_parse_or_is_too_long_is_none() {
        assert!(diagram("this is not mermaid", &colors()).is_none());
        assert!(diagram(&"graph TD\n".repeat(20_000), &colors()).is_none());
    }

    #[test]
    fn an_svgs_size_comes_from_its_size_else_its_view_box() {
        assert_eq!(svg_size(r#"<svg width="10" height="5" viewBox="0 0 300 120">"#), Some((10.0, 5.0)));
        assert_eq!(svg_size(r#"<svg viewBox="0 0 300 120"><g/></svg>"#), Some((300.0, 120.0)));
        assert_eq!(svg_size("<div/>"), None);
    }
}
