//! Diagrams and SVG figures in replies, drawn as images as equations are (`math.rs`): Mermaid laid out and written as
//! SVG in Rust (`mermaid-rs-renderer`, no browser) in the theme's colours, and any SVG (a reply's own, the chart under a
//! table) as a `data:` address Qt's image reads. The web draws the same diagrams with Mermaid's own code
//! (`apps/ui/src/visuals`); the layouts are close, not the same.

use std::collections::HashMap;
use std::sync::mpsc::{channel, Sender};
use std::sync::{LazyLock, Mutex};
use std::thread::JoinHandle;
use std::time::Duration;

use base64::Engine;
use mermaid_rs_renderer::{parse_mermaid, render_with_options, RenderOptions, Theme};

/// The longest diagram source drawn; a longer one shows its source.
pub const DIAGRAM_MAX: usize = 100_000;
/// The most arrows of a diagram drawn, which is Mermaid's own limit on the web. A few lines can hold thousands, and laying
/// them out kept a core of the computer busy without end.
const ARROWS_MAX: usize = 500;
/// One that takes longer is given up, and shows its source: almost all take a tenth of a second, but 300 arrows between 34
/// boxes 20 s, and 500 a minute.
const DRAWN_WITHIN: Duration = Duration::from_secs(10);

/// The theme's colours a diagram takes (`#rrggbb`; Qt's SVG reads no `rgba(…)`).
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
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
    let svg = std::panic::catch_unwind(move || {
        let arrows = parse_mermaid(&source).ok()?.graph.edges.len();
        if arrows > ARROWS_MAX {
            return None;
        }
        render_with_options(&source, options).ok()
    })
    .ok()??;
    let (width, height) = svg_size(&svg)?;
    Some(Figure { url: svg_url(&svg), width, height })
}

/// How a diagram stands that was asked for (`ask`).
#[derive(Debug, Clone, PartialEq)]
pub enum Asked {
    Drawing,
    /// None when it does not parse.
    Drawn(Option<Figure>),
}

/// Called once a diagram is drawn.
type Told = Box<dyn FnOnce() + Send>;

enum Kept {
    Drawing(Vec<Told>),
    Drawn(Option<Figure>),
}

/// The diagrams drawn, by their source and colours. A reply is read whole again at each of its updates, each time with
/// the diagrams before its end.
static KEPT: Mutex<Option<HashMap<(String, DiagramColors), Kept>>> = Mutex::new(None);
/// More than the chats on a screen hold; past it the drawn ones are let go, and drawn again when asked for.
const KEPT_MAX: usize = 100;

/// The diagram, or, when it takes longer than `within`, the thread that is still at it: nothing can end that one early.
fn drawn_within(within: Duration, source: &str, colors: &DiagramColors) -> Result<Option<Figure>, JoinHandle<()>> {
    let (done, drawn) = channel();
    let (source, colors) = (source.to_owned(), colors.clone());
    let drawing = std::thread::spawn(move || {
        let _ = done.send(diagram(&source, &colors));
    });
    drawn.recv_timeout(within).map_err(|_| drawing)
}

/// The diagrams that wait to be drawn, one after the other. Of those given up no more than two go on beside the next one.
static WAITING: LazyLock<Sender<(String, DiagramColors)>> = LazyLock::new(|| {
    let (waiting, next) = channel::<(String, DiagramColors)>();
    let draw = move || {
        let mut late: Vec<JoinHandle<()>> = Vec::new();
        for key in next {
            late.retain(|drawing| !drawing.is_finished());
            if late.len() == 2 {
                let _ = late.remove(0).join();
            }
            let drawn = drawn_within(DRAWN_WITHIN, &key.0, &key.1).unwrap_or_else(|drawing| {
                late.push(drawing);
                None
            });
            let before = KEPT.lock().unwrap().get_or_insert_default().insert(key, Kept::Drawn(drawn));
            if let Some(Kept::Drawing(waiting)) = before {
                waiting.into_iter().for_each(|told| told());
            }
        }
    };
    std::thread::Builder::new().name("diagrams".into()).spawn(draw).expect("a thread for the diagrams");
    waiting
});

/// A diagram as it stands, begun the first time: one takes about 70 ms, the first of a run more, as the computer's fonts
/// are read. `told` is called once it is drawn, if it is not yet.
pub fn ask(source: &str, colors: &DiagramColors, told: impl FnOnce() + Send + 'static) -> Asked {
    let key = (source.to_owned(), colors.clone());
    let mut held = KEPT.lock().unwrap();
    let kept = held.get_or_insert_default();
    match kept.get_mut(&key) {
        Some(Kept::Drawn(drawn)) => return Asked::Drawn(drawn.clone()),
        Some(Kept::Drawing(waiting)) => {
            waiting.push(Box::new(told));
            return Asked::Drawing;
        }
        None => {}
    }
    if kept.len() >= KEPT_MAX {
        kept.retain(|_, one| matches!(one, Kept::Drawing(_)));
    }
    kept.insert(key.clone(), Kept::Drawing(vec![Box::new(told)]));
    drop(held);
    let _ = WAITING.send(key);
    Asked::Drawing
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
    fn a_diagram_asked_for_is_drawn_once_and_everyone_who_asked_is_told() {
        let source = "graph TD\nasked --> once";
        let (told, heard) = std::sync::mpsc::channel();
        let tell = |told: &std::sync::mpsc::Sender<()>| {
            let told = told.clone();
            move || told.send(()).unwrap()
        };
        assert_eq!(ask(source, &colors(), tell(&told)), Asked::Drawing);
        // Asked again meanwhile it is still being drawn, or just drawn.
        let again = ask(source, &colors(), tell(&told));
        heard.recv_timeout(std::time::Duration::from_secs(20)).unwrap();
        if again == Asked::Drawing {
            heard.recv_timeout(std::time::Duration::from_secs(20)).unwrap();
        }
        let Asked::Drawn(Some(drawn)) = ask(source, &colors(), || unreachable!()) else { panic!("not drawn") };
        assert_eq!(Some(drawn), diagram(source, &colors()));
    }

    #[test]
    fn a_diagram_that_does_not_parse_or_is_too_long_is_none() {
        assert!(diagram("this is not mermaid", &colors()).is_none());
        assert!(diagram(&"graph TD\n".repeat(20_000), &colors()).is_none());
    }

    /// Two rows of boxes, each joined to each of the other row.
    fn rows(count: usize) -> String {
        let row = |name: &str| (0..count).map(|at| format!("{name}{at}")).collect::<Vec<_>>().join(" & ");
        format!("flowchart TD\n{} --> {}", row("a"), row("b"))
    }

    #[test]
    fn a_diagram_with_more_arrows_than_mermaid_draws_is_none_at_once() {
        let from = std::time::Instant::now();
        assert!(diagram(&rows(40), &colors()).is_none());
        assert!(from.elapsed() < Duration::from_secs(1), "{:?}", from.elapsed());
        assert!(diagram(&rows(3), &colors()).is_some());
    }

    #[test]
    fn a_diagram_that_takes_too_long_is_given_up() {
        assert!(drawn_within(Duration::from_millis(100), &rows(20), &colors()).is_err());
        assert!(drawn_within(Duration::from_secs(20), "graph TD\nin --> time", &colors()).unwrap().is_some());
    }

    #[test]
    fn an_svgs_size_comes_from_its_size_else_its_view_box() {
        assert_eq!(svg_size(r#"<svg width="10" height="5" viewBox="0 0 300 120">"#), Some((10.0, 5.0)));
        assert_eq!(svg_size(r#"<svg viewBox="0 0 300 120"><g/></svg>"#), Some((300.0, 120.0)));
        assert_eq!(svg_size("<div/>"), None);
    }
}
