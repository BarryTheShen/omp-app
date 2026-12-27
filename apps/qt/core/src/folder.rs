//! Folder paths in the app protocol, and the home folder inferred from the server's display path.

/// The FolderPath contract: absolute POSIX or drive-rooted, without trailing separators (except on the root).
pub(crate) fn path(path: &str) -> Option<&str> {
    let separator = |byte| matches!(byte, b'/' | b'\\');
    let bytes = path.as_bytes();
    let root = match bytes {
        [b'/', ..] => 1,
        [drive, b':', slash, ..] if drive.is_ascii_alphabetic() && separator(*slash) => 3,
        _ => return None,
    };
    let mut end = bytes.len();
    while end > root && separator(bytes[end - 1]) {
        end -= 1;
    }
    Some(&path[..end])
}

/// As the web's homeOf: only a matching tilde path tells us where the server's home is.
pub fn home_of<'a>(folder: &'a str, shown: &str) -> Option<&'a str> {
    if shown == "~" {
        return Some(folder);
    }
    shown.strip_prefix('~').filter(|tail| tail.starts_with('/')).and_then(|tail| folder.strip_suffix(tail)).and_then(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_server_display_path_only_identifies_home_when_it_matches() {
        assert_eq!(home_of("/home/me/code", "~/code"), Some("/home/me"));
        assert_eq!(home_of("/home/me", "~"), Some("/home/me"));
        assert_eq!(home_of("/srv/app", "/srv/app"), None);
        assert_eq!(home_of("/data/me/code", "~/elsewhere"), None);
        assert_eq!(home_of("/code", "~/code"), None);
    }
}
