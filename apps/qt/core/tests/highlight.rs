//! Code's colours in a reply (`highlight.rs`): what a reader sees coloured in the common languages, and when a block
//! stays in the text's colour.

use omp_core::highlight::{highlight, Syn, MAX_HIGHLIGHT_BYTES};

/// The colour each piece of `code` gets, with the pieces' text.
fn coloured(code: &str, language: &str) -> Vec<(Option<Syn>, String)> {
    highlight(code, language).expect("a known language")
}

fn colour_of(runs: &[(Option<Syn>, String)], text: &str) -> Option<Syn> {
    runs.iter()
        .find(|(_, run)| run.contains(text))
        .unwrap_or_else(|| panic!("{text:?} in {runs:?}"))
        .0
}

#[test]
fn typescript_keywords_strings_numbers_comments() {
    let runs = coloured("// sum\nconst total = add(1, \"two\");\n", "ts");
    assert_eq!(colour_of(&runs, "// sum"), Some(Syn::Comment));
    assert_eq!(colour_of(&runs, "const"), Some(Syn::Keyword));
    assert_eq!(colour_of(&runs, "1"), Some(Syn::Number));
    assert_eq!(colour_of(&runs, "two"), Some(Syn::String));
    // The runs are the code, in order, with nothing lost.
    assert_eq!(runs.iter().map(|(_, text)| text.as_str()).collect::<String>(), "// sum\nconst total = add(1, \"two\");\n");
}

#[test]
fn python_and_bash_and_json_by_their_usual_names() {
    let runs = coloured("def greet(name):\n    return f\"hi {name}\"\n", "py");
    assert_eq!(colour_of(&runs, "def"), Some(Syn::Keyword));
    assert_eq!(colour_of(&runs, "greet"), Some(Syn::Function));
    let runs = coloured("ls -la # list\n", "sh");
    assert_eq!(colour_of(&runs, "# list"), Some(Syn::Comment));
    let runs = coloured("{\"name\": true}", "json");
    assert_eq!(colour_of(&runs, "true"), Some(Syn::Number));
    for language in ["typescript", "TSX", "python", "bash", "rust", "go", "yaml", "toml", "dockerfile", "diff", "sql"] {
        assert!(highlight("x", language).is_some(), "{language}");
    }
}

#[test]
fn unknown_or_no_language_and_overlong_code_stay_plain() {
    assert!(highlight("x", "").is_none());
    assert!(highlight("x", "no-such-language").is_none());
    assert!(highlight("x", "text").is_none());
    assert!(highlight(&"a".repeat(MAX_HIGHLIGHT_BYTES + 1), "ts").is_none());
}
