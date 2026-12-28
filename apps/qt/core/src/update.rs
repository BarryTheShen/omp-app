//! The desktop app installs a newer release of itself, as the Tauri window does (`apps/desktop/src-tauri/src/update.rs`):
//! it downloads the release's package and checksums from the desktop app's own release list, checks that the release's key
//! signed the checksums and that the package is the one they name, and installs it through `pkexec`, so Ubuntu asks the
//! person's password: only because they chose Update, never on its own.
//! Only a newer release than this one installs, so nothing can move the app back. The desktop app's releases,
//! `desktop-v<version>`, live in a repository of their own (`omp-app-desktop`, releases only), apart from the server's
//! `v<version>` (until 0.2.97 they sat among those); one is offered only when it carries this app's package
//! (`omp-desktop_<version>_amd64.deb` in its `SHA256SUMS`).

use std::path::Path;
use std::process::Command;

use base64::Engine;

/// The public half of the key the desktop app's releases are signed with (Ed25519, DER in base64: its last 32 bytes are the
/// key itself). Whoever can change the files of a release does not have the other half.
const RELEASE_KEY: &str = "MCowBQYDK2VwAyEAj6Kgux7vPB4Hq2pEHMKUrsLHVknLCee9j/ppqmrOZGo=";

/// The desktop app's releases; `OMP_DESKTOP_RELEASES` names another place laid out the same (a mirror, a test server).
pub fn releases() -> String {
    std::env::var("OMP_DESKTOP_RELEASES")
        .ok()
        .filter(|base| base.starts_with("https://") || base.starts_with("http://127.0.0.1"))
        .unwrap_or_else(|| "https://github.com/BarryTheShen/omp-app-desktop/releases".to_owned())
}

/// This app's package of a release.
pub fn package_name(version: &str) -> String {
    format!("omp-desktop_{version}_amd64.deb")
}

/// The release list (GitHub's API); `OMP_DESKTOP_RELEASE_LIST` names another place that answers the same (a test).
fn release_list() -> String {
    std::env::var("OMP_DESKTOP_RELEASE_LIST")
        .ok()
        .filter(|url| url.starts_with("https://") || url.starts_with("http://127.0.0.1") || url.starts_with("file://"))
        .unwrap_or_else(|| "https://api.github.com/repos/BarryTheShen/omp-app-desktop/releases?per_page=50".to_owned())
}

/// A desktop release's download folder: `<releases>/download/desktop-v<version>`.
fn download_folder(version: &str) -> String {
    format!("{}/download/desktop-v{version}", releases())
}

/// The newest desktop version a release list (GitHub's JSON) names by its `desktop-v<version>` tags; drafts are not
/// releases yet, and a tag that is no plain version is skipped.
pub fn newest_desktop(list: &str) -> Option<String> {
    let releases: Vec<serde_json::Value> = serde_json::from_str(list).ok()?;
    releases
        .iter()
        .filter(|release| release["draft"].as_bool() != Some(true))
        .filter_map(|release| release["tag_name"].as_str()?.strip_prefix("desktop-v"))
        .filter_map(|version| numbers(version).map(|found| (found, version.to_owned())))
        .max_by_key(|(found, _)| *found)
        .map(|(_, version)| version)
}

/// The three numbers of a version (`0.3.1684`); None for anything else.
fn numbers(version: &str) -> Option<[u64; 3]> {
    let mut parts = version.split('.').map(|part| {
        if !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()) {
            part.parse::<u64>().ok()
        } else {
            None
        }
    });
    let found = [parts.next()??, parts.next()??, parts.next()??];
    parts.next().is_none().then_some(found)
}

/// Whether `wanted` is a newer release than `running` (both three numbers).
pub fn is_newer(wanted: &str, running: &str) -> bool {
    matches!((numbers(wanted), numbers(running)), (Some(a), Some(b)) if a > b)
}

/// The checksum `SHA256SUMS` gives for `name`.
pub fn sum_for(sums: &str, name: &str) -> Option<String> {
    sums.lines().find_map(|line| {
        let mut fields = line.split_whitespace();
        let sum = fields.next()?;
        (fields.next()?.trim_start_matches('*') == name).then(|| sum.to_lowercase())
    })
}

/// Whether the other half of `key` signed `sums`.
fn signed_by(key: &str, sums: &[u8], signature: &[u8]) -> bool {
    let Ok(key) = base64::engine::general_purpose::STANDARD.decode(key) else { return false };
    let key = &key[key.len().saturating_sub(32)..];
    ring::signature::UnparsedPublicKey::new(&ring::signature::ED25519, key).verify(sums, signature).is_ok()
}

fn run(command: &mut Command, what: &str) -> Result<String, String> {
    bytes_of(command, what).map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
}

fn bytes_of(command: &mut Command, what: &str) -> Result<Vec<u8>, String> {
    let output = command.output().map_err(|error| format!("{what} could not start: {error}"))?;
    if output.status.success() {
        return Ok(output.stdout);
    }
    let said = String::from_utf8_lossy(&output.stderr);
    Err(match output.status.code() {
        // pkexec: the password dialog was dismissed, or the password was not accepted.
        Some(126) | Some(127) if what == "the install" => "the password was not given".to_string(),
        _ => format!("{what} failed: {}", said.trim().lines().last().unwrap_or("no message")),
    })
}

/// The size of what `url` serves after its redirects (`Content-Length` of the last answer); None when it does not say.
fn size_of(url: &str) -> Option<u64> {
    let headers = run(Command::new("curl").args(["-fsIL", "--max-time", "30"]).arg(url), "asking the size").ok()?;
    content_length(&headers)
}

/// The last `Content-Length` of a run of answers' headers (redirects first, the file's last).
fn content_length(headers: &str) -> Option<u64> {
    headers
        .lines()
        .filter_map(|line| line.split_once(':'))
        .filter(|(name, _)| name.trim().eq_ignore_ascii_case("content-length"))
        .filter_map(|(_, value)| value.trim().parse::<u64>().ok())
        .last()
        .filter(|length| *length > 0)
}

/// Downloads `url` into `to`, telling `progress` the bytes written so far and the total (None when not known) about
/// four times a second while it runs; blocks.
fn download_counted(url: &str, to: &Path, progress: &dyn Fn(u64, Option<u64>)) -> Result<(), String> {
    let total = size_of(url);
    let what = format!("downloading {url}");
    let mut child = Command::new("curl")
        .args(["-fsSL", "--max-time", "600", "-o"])
        .arg(to)
        .arg(url)
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|error| format!("{what} could not start: {error}"))?;
    loop {
        progress(std::fs::metadata(to).map(|meta| meta.len()).unwrap_or(0), total);
        match child.try_wait().map_err(|error| format!("{what}: {error}"))? {
            Some(status) if status.success() => break,
            Some(_) => {
                let mut said = String::new();
                if let Some(mut stderr) = child.stderr.take() {
                    use std::io::Read;
                    let _ = stderr.read_to_string(&mut said);
                }
                return Err(format!("{what} failed: {}", said.trim().lines().last().unwrap_or("no message")));
            }
            None => std::thread::sleep(std::time::Duration::from_millis(250)),
        }
    }
    progress(std::fs::metadata(to).map(|meta| meta.len()).unwrap_or(0), total);
    Ok(())
}

/// The release's checksums, read without keeping them, once the signature beside them shows that the release's key made
/// them.
fn sums_of(version: &str) -> Result<String, String> {
    let read = |url: &str| {
        bytes_of(Command::new("curl").args(["-fsSL", "--max-time", "60"]).arg(url), &format!("downloading {url}"))
    };
    let url = format!("{}/SHA256SUMS", download_folder(version));
    let sums = read(&url)?;
    if !signed_by(RELEASE_KEY, &sums, &read(&format!("{url}.sig"))?) {
        return Err(format!("the release {version} is not signed with this app's key: nothing was installed"));
    }
    String::from_utf8(sums).map_err(|error| error.to_string())
}

/// The newest desktop release, when it is newer than `running` and carries this app's package; blocks (the network).
pub fn offered(running: &str) -> Option<String> {
    let list = run(
        Command::new("curl").args(["-fsSL", "--max-time", "60", "-H", "Accept: application/vnd.github+json"]).arg(release_list()),
        "reading the release list",
    )
    .ok()?;
    let latest = newest_desktop(&list)?;
    (is_newer(&latest, running) && sums_of(&latest).is_ok_and(|sums| sum_for(&sums, &package_name(&latest)).is_some()))
        .then_some(latest)
}

/// Downloads, checks and installs this app's package of `version` (newer than `running`) into `folder`; blocks.
/// `progress` hears the package's bytes as they arrive, and the total when the release says it.
pub fn install(
    version: &str,
    running: &str,
    folder: &Path,
    progress: &dyn Fn(u64, Option<u64>),
) -> Result<(), String> {
    if !is_newer(version, running) {
        return Err(format!("{version} is not newer than this desktop app ({running})"));
    }
    std::fs::create_dir_all(folder).map_err(|error| format!("{}: {error}", folder.display()))?;
    let name = package_name(version);
    let deb = folder.join(&name);
    let expected = sum_for(&sums_of(version)?, &name).ok_or(format!("the release lists no checksum for {name}"))?;
    download_counted(&format!("{}/{name}", download_folder(version)), &deb, progress)?;
    let actual = run(Command::new("sha256sum").arg(&deb), "checking the package")?;
    if actual.split_whitespace().next() != Some(expected.as_str()) {
        let _ = std::fs::remove_file(&deb);
        return Err(format!("the downloaded {name} does not match the release's checksum: nothing was installed"));
    }
    run(
        Command::new("pkexec").args(["env", "DEBIAN_FRONTEND=noninteractive", "apt-get", "install", "-y", "-q"]).arg(&deb),
        "the install",
    )?;
    Ok(())
}

/// The command to run by hand when the app cannot update itself, as the web app's Settings shows it.
pub fn by_hand(version: &str) -> String {
    let name = package_name(version);
    format!("wget {}/{name} && sudo apt install ./{name}", download_folder(version))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_newer_release_by_number_installs() {
        assert!(is_newer("0.3.1700", "0.3.1684"));
        assert!(is_newer("0.4.0", "0.3.1684"));
        assert!(!is_newer("0.3.999", "0.3.1684"));
        assert!(!is_newer("0.3.1684", "0.3.1684"));
        assert!(!is_newer("0.3.1700; rm -rf ~", "0.3.1684"));
        assert!(!is_newer("0.3", "0.3.1684"));
        assert!(!is_newer("0.3.1700.1", "0.3.1684"));
        let dir = std::env::temp_dir();
        assert!(install("0.3.1", "0.3.2", &dir, &|_, _| ()).unwrap_err().contains("not newer"));
    }

    #[test]
    fn the_size_is_the_last_answers_after_its_redirects() {
        let headers = "HTTP/2 302\r\ncontent-length: 0\r\nlocation: x\r\n\r\nHTTP/2 200\r\nContent-Length: 4116514\r\n\r\n";
        assert_eq!(content_length(headers), Some(4116514));
        assert_eq!(content_length("HTTP/2 200\r\n\r\n"), None);
        assert_eq!(content_length("HTTP/2 200\r\ncontent-length: 0\r\n\r\n"), None);
    }

    #[test]
    fn a_download_reports_its_bytes_and_ends_at_the_whole_file() {
        let dir = std::env::temp_dir().join(format!("omp-update-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let source = dir.join("source.bin");
        std::fs::write(&source, vec![7u8; 300_000]).unwrap();
        let seen = std::sync::Mutex::new(Vec::new());
        let url = format!("file://{}", source.display());
        download_counted(&url, &dir.join("copy.bin"), &|got, total| seen.lock().unwrap().push((got, total))).unwrap();
        let seen = seen.into_inner().unwrap();
        assert_eq!(seen.last().map(|(got, _)| *got), Some(300_000));
        assert!(seen.windows(2).all(|pair| pair[0].0 <= pair[1].0), "the count only grows");
        let missing = format!("file://{}", dir.join("nothing-here").display());
        assert!(download_counted(&missing, &dir.join("x.bin"), &|_, _| ()).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_newest_desktop_release_is_found_among_the_servers_releases() {
        let list = r#"[
            {"tag_name": "v0.3.2165", "draft": false},
            {"tag_name": "desktop-v0.2.93", "draft": false},
            {"tag_name": "desktop-v0.2.100", "draft": false},
            {"tag_name": "desktop-v0.2.101", "draft": true},
            {"tag_name": "desktop-v0.3.x", "draft": false},
            {"tag_name": "desktop-v0.2.99", "draft": false}
        ]"#;
        assert_eq!(newest_desktop(list).as_deref(), Some("0.2.100"));
        assert_eq!(newest_desktop(r#"[{"tag_name": "v0.3.2165"}]"#), None);
        assert_eq!(newest_desktop("not json"), None);
        assert_eq!(
            by_hand("0.2.100"),
            "wget https://github.com/BarryTheShen/omp-app-desktop/releases/download/desktop-v0.2.100/omp-desktop_0.2.100_amd64.deb && sudo apt install ./omp-desktop_0.2.100_amd64.deb"
        );
    }

    #[test]
    fn only_the_releases_own_key_signs() {
        use ring::signature::KeyPair;
        let key = ring::signature::Ed25519KeyPair::from_seed_unchecked(&[7; 32]).unwrap();
        let public = [b"012345678901".as_slice(), key.public_key().as_ref()].concat();
        let public = base64::engine::general_purpose::STANDARD.encode(public);
        let sums = b"aaa  omp-desktop_0.2.1100_amd64.deb\n";
        let signature = key.sign(sums);
        assert!(signed_by(&public, sums, signature.as_ref()));
        assert!(!signed_by(&public, b"aab  omp-desktop_0.2.1100_amd64.deb\n", signature.as_ref()));
        assert!(!signed_by(RELEASE_KEY, sums, signature.as_ref()));
        assert!(!signed_by(&public, sums, b""));
        // One made with the release's key itself, over these very bytes.
        let real = "Wpt0/2/Q+K572nXi4NGjVnajjdILXC27jo6tzqoswKkk0CHMx9n4/vI9RQYij6tbqu0aQMrZVukp5RMTYKfzBQ==";
        let real = base64::engine::general_purpose::STANDARD.decode(real).unwrap();
        assert!(signed_by(RELEASE_KEY, b"a release's checksums\n", &real));
    }

    #[test]
    fn the_checksum_is_the_one_listed_for_the_package() {
        let sums = "aaa  omp-app_0.3.1700_amd64.deb\nBBB *omp-desktop_0.3.1700_amd64.deb\n";
        assert_eq!(sum_for(sums, &package_name("0.3.1700")).as_deref(), Some("bbb"));
        assert_eq!(sum_for(sums, &package_name("0.3.1699")), None);
        assert_eq!(sum_for(sums, "omp-app-desktop_0.3.1700_amd64.deb"), None);
    }
}
