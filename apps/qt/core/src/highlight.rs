//! Code's colours in a reply (#8), as the web app's (`tool-render/highlight.ts`, highlight.js): the code cut into runs,
//! each in one of the theme's nine code colours (`syn-*`) or the text's own. The grammars are Sublime Text's, through
//! syntect, with bat's extra ones (two-face: TypeScript, TOML, Dockerfile, Kotlin, Swift and more). A grammar's scopes
//! are mapped to the colours as the web's stylesheet maps highlight.js's classes (`.hljs-keyword` → `--syn-keyword`, …).

use std::sync::OnceLock;

use syntect::easy::ScopeRangeIterator;
use syntect::parsing::{ParseState, Scope, ScopeStack, SyntaxSet};
use syntect::util::LinesWithEndings;

/// The theme's code colours (`syn-*` in `ThemeData.qml`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Syn {
    Keyword,
    String,
    Number,
    Comment,
    Function,
    Type,
    Property,
    Variable,
    Operator,
}

impl Syn {
    /// The colour's name in the theme (`syn-<name>`).
    pub fn name(self) -> &'static str {
        match self {
            Syn::Keyword => "keyword",
            Syn::String => "string",
            Syn::Number => "number",
            Syn::Comment => "comment",
            Syn::Function => "function",
            Syn::Type => "type",
            Syn::Property => "property",
            Syn::Variable => "variable",
            Syn::Operator => "operator",
        }
    }
}

/// Code longer than this is shown in the text's own colour: colouring it would hold the window up.
pub const MAX_HIGHLIGHT_BYTES: usize = 200 * 1024;

/// A grammar's scopes (as prefixes) and their colour, most specific first: the innermost scope of a piece of code that
/// has one decides. `storage` (`fn`, `let`, `class`, `int`) reads as a keyword, as highlight.js colours those.
const MAP: &[(&str, Syn)] = &[
    ("comment", Syn::Comment),
    ("punctuation.definition.comment", Syn::Comment),
    ("string", Syn::String),
    ("constant.character.escape", Syn::String),
    ("constant.other.symbol", Syn::Number),
    ("constant.numeric", Syn::Number),
    ("constant.language", Syn::Number),
    ("keyword.operator", Syn::Operator),
    ("keyword", Syn::Keyword),
    ("storage", Syn::Keyword),
    ("entity.name.tag", Syn::Keyword),
    ("meta.preprocessor", Syn::Keyword),
    ("entity.name.function", Syn::Function),
    ("support.function", Syn::Function),
    ("variable.function", Syn::Function),
    ("markup.heading", Syn::Function),
    ("entity.name.section", Syn::Function),
    ("entity.name.type", Syn::Type),
    ("entity.name.class", Syn::Type),
    ("entity.other.inherited-class", Syn::Type),
    ("support.type.property-name", Syn::Property),
    ("support.type", Syn::Type),
    ("support.class", Syn::Type),
    ("entity.other.attribute-name", Syn::Property),
    ("variable.other.member", Syn::Property),
    ("variable.other.property", Syn::Property),
    ("meta.mapping.key", Syn::Property),
    ("variable.parameter", Syn::Variable),
    ("variable.other.readwrite.shell", Syn::Variable),
    ("variable.other.constant", Syn::Number),
];

struct Grammars {
    syntaxes: SyntaxSet,
    map: Vec<(Scope, Syn)>,
}

fn grammars() -> &'static Grammars {
    static GRAMMARS: OnceLock<Grammars> = OnceLock::new();
    GRAMMARS.get_or_init(|| Grammars {
        syntaxes: two_face::syntax::extra_newlines(),
        map: MAP
            .iter()
            .map(|(scope, syn)| (Scope::new(scope).expect("a scope name"), *syn))
            .collect(),
    })
}

/// The colour of a piece of code inside these scopes: its innermost scope that has one.
fn colour(stack: &ScopeStack, map: &[(Scope, Syn)]) -> Option<Syn> {
    stack.as_slice().iter().rev().find_map(|scope| {
        map.iter()
            .find(|(prefix, _)| prefix.is_prefix_of(*scope))
            .map(|(_, syn)| *syn)
    })
}

/// A code block's language as written after its fence (`ts`, `typescript`, `py`, `bash`, `Dockerfile`): a grammar's name
/// or one of its file extensions, in any case.
fn grammar_for<'a>(syntaxes: &'a SyntaxSet, language: &str) -> Option<&'a syntect::parsing::SyntaxReference> {
    let language = language.trim();
    if language.is_empty() {
        return None;
    }
    let lower = language.to_ascii_lowercase();
    let alias = match lower.as_str() {
        "sh" | "shell" | "zsh" | "console" | "shellsession" => "bash",
        "py" | "python3" => "python",
        "js" | "jsx" | "mjs" | "cjs" => "js",
        "ts" | "tsx" | "mts" | "cts" => "ts",
        "yml" => "yaml",
        "md" => "markdown",
        "rs" => "rust",
        "golang" => "go",
        "c++" | "cxx" | "hpp" => "cpp",
        "cs" | "c#" => "cs",
        "kt" | "kts" => "kt",
        "rb" => "rb",
        "jsonc" | "json5" | "ndjson" => "json",
        "ipynb" => "json",
        "dockerfile" => "Dockerfile",
        "make" | "makefile" | "mk" => "Makefile",
        "html" | "xml" | "svg" => &lower,
        other => other,
    };
    syntaxes
        .find_syntax_by_token(alias)
        .or_else(|| syntaxes.find_syntax_by_token(language))
        .filter(|syntax| syntax.name != "Plain Text")
}

/// The code in runs, each with its colour (None: the text's own), adjacent runs of one colour joined. None when the
/// language is not known, the code is too long, or a grammar fails on it: then the block shows in the text's colour.
pub fn highlight(code: &str, language: &str) -> Option<Vec<(Option<Syn>, String)>> {
    if code.len() > MAX_HIGHLIGHT_BYTES {
        return None;
    }
    let grammars = grammars();
    let syntax = grammar_for(&grammars.syntaxes, language)?;
    let mut state = ParseState::new(syntax);
    let mut stack = ScopeStack::new();
    let mut runs: Vec<(Option<Syn>, String)> = Vec::new();
    for line in LinesWithEndings::from(code) {
        let ops = state.parse_line(line, &grammars.syntaxes).ok()?;
        for (range, op) in ScopeRangeIterator::new(&ops, line) {
            stack.apply(op).ok()?;
            if range.is_empty() {
                continue;
            }
            let syn = colour(&stack, &grammars.map);
            let text = &line[range];
            match runs.last_mut() {
                Some((last, joined)) if *last == syn => joined.push_str(text),
                _ => runs.push((syn, text.to_owned())),
            }
        }
    }
    Some(runs)
}
