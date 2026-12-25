//! A provider that is signed out, found in what omp says of it (contracts' `chat-host/signed-out.ts`): a turn that ended
//! or a message refused for want of a key, omp's notice as an account is signed out, and the app's own words for both.

use serde_json::{json, Value};

/// Providers a person knows by another name than omp's, by omp's id.
const KNOWN_AS: [(&str, &str); 2] = [("anthropic", "Claude"), ("openai-codex", "ChatGPT")];
/// And by how omp's name for their sign-in starts.
const LISTED_AS: [(&str, &str); 2] = [("Anthropic (Claude", "Claude"), ("ChatGPT ", "ChatGPT")];

const SIGNED_OUT: &str = " is signed out on the app's computer.";
const WHAT_NOW: &str = "Sign in to go on with this chat, or choose another model.";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SignedOut {
    /// The provider: `Claude`.
    pub name: String,
    /// The one account that was signed out, by its email; without it, nobody is signed in to the provider.
    pub account: Option<String>,
    /// What happened: `Claude is signed out`.
    pub title: String,
    /// What to do about it.
    pub text: &'static str,
}

impl SignedOut {
    pub fn to_json(&self) -> Value {
        json!({ "name": self.name, "account": self.account, "title": self.title, "text": self.text })
    }
}

/// What omp's name for a provider's sign-in comes down to in a sentence: `Claude`, `GitHub Copilot`.
fn sign_in_word(listed: &str) -> &str {
    let known = LISTED_AS.iter().find(|(start, _)| listed.starts_with(start));
    known.map_or_else(|| listed.find(" (").map_or(listed, |at| &listed[..at]), |(_, word)| word)
}

fn without<'a>(text: &'a str, start: &str) -> &'a str {
    text.strip_prefix(start).unwrap_or(text)
}

/// The provider's id in omp's "No API key for provider: anthropic".
fn keyless(text: &str) -> Option<&str> {
    let named = without(without(text.strip_prefix("No API key ")?, "found ").strip_prefix("for ")?, "provider: ");
    let ends = |character: char| !(character.is_ascii_alphanumeric() || matches!(character, '_' | '.' | '-'));
    let id = named[..named.find(ends).unwrap_or(named.len())].trim_end_matches(['.', '-']);
    (!id.is_empty()).then_some(id)
}

/// The sign-in a failure or a notice says is missing; none for any other text.
pub fn signed_out_of(text: &str) -> Option<SignedOut> {
    let own = text.find(SIGNED_OUT).filter(|at| *at > 0).map(|at| &text[..at]);
    let word = own.or_else(|| {
        let id = keyless(text)?;
        Some(KNOWN_AS.iter().find(|(known, _)| *known == id).map_or(id, |(_, word)| word))
    });
    if let Some(word) = word {
        return Some(SignedOut {
            name: word.to_owned(),
            account: None,
            title: format!("{word} is signed out"),
            text: WHAT_NOW,
        });
    }
    let said = &text[..text.find(" was signed out automatically.")?];
    let said = without(without(said, "An "), "A ");
    let (listed, account) = match said.strip_suffix(" account") {
        Some(listed) => (listed, None),
        None => {
            let (listed, account) = said.split_once(" account ")?;
            (listed, Some(account).filter(|account| !account.contains(char::is_whitespace))?.into())
        }
    };
    if listed.is_empty() || listed.contains('\n') {
        return None;
    }
    let word = sign_in_word(listed);
    let whose = account.map_or_else(String::new, |account: &str| format!(" {account}"));
    Some(SignedOut {
        name: word.to_owned(),
        account: account.map(str::to_owned),
        title: format!("Your {word} account{whose} was signed out"),
        text: "Sign in to it again.",
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn said(text: &str) -> Option<(String, Option<String>, String)> {
        signed_out_of(text).map(|out| (out.name, out.account, out.title))
    }

    #[test]
    fn what_omp_and_the_app_say_of_a_missing_sign_in_is_one_thing() {
        let claude = Some(("Claude".to_owned(), None, "Claude is signed out".to_owned()));
        for text in [
            "Claude is signed out on the app's computer. Sign in to go on with this chat, or choose another model.",
            "No API key for provider: anthropic",
            "No API key for provider: anthropic (session 01a2 is restricted to its OAuth account pool)",
            "No API key found for anthropic.\n\nUse /login, or set an API key environment variable.",
            "No API key for anthropic/claude-opus-5-6",
        ] {
            assert_eq!(said(text), claude, "{text}");
        }
        assert_eq!(said("No API key for provider: openai-codex").unwrap().0, "ChatGPT");
        assert_eq!(said("No API key for provider: stand-in").unwrap().2, "stand-in is signed out");
    }

    #[test]
    fn an_account_signed_out_says_which() {
        let one = |listed: &str| format!("{listed} was signed out automatically. Run /login to sign in again.");
        assert_eq!(
            said(&one("An Anthropic (Claude Pro/Max) account a@example.com")),
            Some(("Claude".into(), Some("a@example.com".into()), "Your Claude account a@example.com was signed out".into())),
        );
        assert_eq!(said(&one("A Cursor (Claude, GPT, etc.) account")).unwrap().2, "Your Cursor account was signed out");
        assert_eq!(
            said(&one("A GitHub Copilot account")),
            Some(("GitHub Copilot".into(), None, "Your GitHub Copilot account was signed out".into())),
        );
    }

    #[test]
    fn any_other_failure_is_none() {
        for text in ["", "401 Invalid API key", "429 No API key quota left", " is signed out on the app's computer.", "No API key for ", "It was signed out automatically."] {
            assert_eq!(signed_out_of(text), None, "{text}");
        }
    }
}
