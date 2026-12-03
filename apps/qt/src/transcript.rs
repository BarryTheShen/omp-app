//! The spike's chat: `count` rows of Markdown made in Rust, as the real client will hand QML its transcript rows. Each
//! row is one of the shapes a chat holds (a heading and paragraph, a list, a code block, a table, a quote, a long
//! paragraph, a tool step), so the list scrolls and resizes over the kinds of text it will really draw.

#[cxx_qt::bridge]
pub mod qobject {
    unsafe extern "C++" {
        include!("cxx-qt-lib/qstring.h");
        type QString = cxx_qt_lib::QString;
    }

    extern "RustQt" {
        #[qobject]
        #[qml_element]
        #[qproperty(i32, count)]
        type Transcript = super::TranscriptRust;

        /// The Markdown of row `index`.
        #[qinvokable]
        #[cxx_name = "markdownAt"]
        fn markdown_at(&self, index: i32) -> QString;

        /// Whether row `index` is the person's own message (drawn as a bubble on the right).
        #[qinvokable]
        #[cxx_name = "isMine"]
        fn is_mine(&self, index: i32) -> bool;
    }
}

use cxx_qt_lib::QString;

pub struct TranscriptRust {
    count: i32,
}

impl Default for TranscriptRust {
    fn default() -> Self {
        Self { count: 5000 }
    }
}

const SHAPES: usize = 8;

fn markdown(index: i32) -> String {
    let n = index + 1;
    match index as usize % SHAPES {
        0 => format!("Can you check why message {n} loads slowly on the phone?"),
        1 => format!(
            "### Step {n}\n\nThe window holds **{n} entries**; most of its bytes were tool output nobody opened. \
             The server now leaves out what no card draws, and a 1 MB window reaches back 500 entries instead of 202."
        ),
        2 => format!(
            "- read `packages/server/src/modules/A1/sessions/window.ts`\n- found `cutOutputs` at line {n}\n- \
             measured 16.4 MB → 5.4 MB\n- tests: 245 pass, 0 fail"
        ),
        3 => format!(
            "```rust\nfn window(budget: usize) -> Vec<Entry> {{\n    let mut used = 0; // row {n}\n    \
             entries().take_while(|e| {{ used += e.len(); used <= budget }}).collect()\n}}\n```"
        ),
        4 => format!(
            "| What | MB | Drawn |\n|---|---|---|\n| bash trace | 10.4 | never |\n| thinking signatures | 2.4 | \
             never |\n| row {n} output | 3.1 | when opened |"
        ),
        5 => format!(
            "> Row {n}: a quote, as answers carry them, with *emphasis* and a [link](https://example.com)."
        ),
        6 => format!(
            "⏺ **bash** `cargo build --release` · {}.{} s · exit 0",
            n % 9 + 1,
            n % 10
        ),
        _ => format!(
            "A longer paragraph for row {n}, so lines wrap differently at every width while the window is \
             resized: the list has to lay this text out again on each frame, which is what the web engines \
             could not keep up with at a fractional scale. Qt Quick keeps the laid-out text of each visible \
             row and only re-wraps those on screen."
        ),
    }
}

impl qobject::Transcript {
    pub fn markdown_at(&self, index: i32) -> QString {
        QString::from(markdown(index).as_str())
    }

    pub fn is_mine(&self, index: i32) -> bool {
        index as usize % SHAPES == 0
    }
}
