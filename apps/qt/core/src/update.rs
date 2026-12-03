//! The desktop app installs a newer release of itself, as the Tauri window does (`apps/desktop/src-tauri/src/update.rs`):
//! it downloads the release's package and checksums from omp-app's releases, checks the package, and installs it
//! through `pkexec`, so Ubuntu asks the person's password: only because they chose Update, never on its own. Only a
//! newer release than this one installs, so nothing can move the app back. A release is offered only when it carries
//! this app's package (`omp-desktop_<version>_amd64.deb` in its `SHA256SUMS`).

use std::path::Path;
use std::process::Command;

/// omp-app's releases; `OMP_DESKTOP_RELEASES` names another place laid out the same (a mirror, a test server).
pub fn releases() -> String {
    std::env::var("OMP_DESKTOP_RELEASES")
        .ok()
        .filter(|base| base.starts_with("https://") || base.starts_with("http://127.0.0.1"))
        .unwrap_or_else(|| "https://github.com/BarryTheShen/omp-app/releases".to_owned())
}

/// This app's package of a release.
pub fn package_name(version: &str) -> String {
    format!("omp-desktop_{version}_amd64.deb")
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

fn run(command: &mut Command, what: &str) -> Result<String, String> {
    let output = command.output().map_err(|error| format!("{what} could not start: {error}"))?;
    if output.status.success() {
        return Ok(String::from_utf8_lossy(&output.stdout).into_owned());
    }
    let said = String::from_utf8_lossy(&output.stderr);
    Err(match output.status.code() {
        // pkexec: the password dialog was dismissed, or the password was not accepted.
        Some(126) | Some(127) if what == "the install" => "the password was not given".to_string(),
        _ => format!("{what} failed: {}", said.trim().lines().last().unwrap_or("no message")),
    })
}

fn download(url: &str, to: &Path) -> Result<(), String> {
    run(Command::new("curl").args(["-fsSL", "--max-time", "600", "-o"]).arg(to).arg(url), &format!("downloading {url}"))
        .map(|_| ())
}

/// The release's checksums, read without keeping them.
fn sums_of(version: &str) -> Result<String, String> {
    let url = format!("{}/download/v{version}/SHA256SUMS", releases());
    run(Command::new("curl").args(["-fsSL", "--max-time", "60"]).arg(&url), &format!("downloading {url}"))
}

/// Whether `latest` is a newer release than `running` that carries this app's package; blocks (the network).
pub fn offered(latest: &str, running: &str) -> bool {
    is_newer(latest, running) && sums_of(latest).is_ok_and(|sums| sum_for(&sums, &package_name(latest)).is_some())
}

/// Downloads, checks and installs this app's package of `version` (newer than `running`) into `folder`; blocks.
pub fn install(version: &str, running: &str, folder: &Path) -> Result<(), String> {
    if !is_newer(version, running) {
        return Err(format!("{version} is not newer than this desktop app ({running})"));
    }
    std::fs::create_dir_all(folder).map_err(|error| format!("{}: {error}", folder.display()))?;
    let name = package_name(version);
    let deb = folder.join(&name);
    let expected = sum_for(&sums_of(version)?, &name).ok_or(format!("the release lists no checksum for {name}"))?;
    download(&format!("{}/download/v{version}/{name}", releases()), &deb)?;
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
    format!("wget {}/download/v{version}/{name} && sudo apt install ./{name}", releases())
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
        assert!(install("0.3.1", "0.3.2", &dir).unwrap_err().contains("not newer"));
    }

    #[test]
    fn the_checksum_is_the_one_listed_for_the_package() {
        let sums = "aaa  omp-app_0.3.1700_amd64.deb\nBBB *omp-desktop_0.3.1700_amd64.deb\n";
        assert_eq!(sum_for(sums, &package_name("0.3.1700")).as_deref(), Some("bbb"));
        assert_eq!(sum_for(sums, &package_name("0.3.1699")), None);
        assert_eq!(sum_for(sums, "omp-app-desktop_0.3.1700_amd64.deb"), None);
    }
}
