import Foundation
import Security

/// The paired server the iPhone app keeps in its Keychain (the `OmpVault` plugin writes it: same service and accounts,
/// `apps/ios/plugins/omp-vault`), read by the app's native side for the watch and the widget.
public enum PairedServer {
    static let service = "app.ompapp.client.server"

    /// The address and the key, or nil before pairing (or once the key was dropped).
    public static func read() -> (origin: URL, key: String)? {
        guard let origin = value("origin").flatMap(URL.init(string:)), let key = value("key"), !key.isEmpty else {
            return nil
        }
        return (origin, key)
    }

    private static func value(_ account: String) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var found: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess, let data = found as? Data else {
            return nil
        }
        return String(data: data, encoding: .utf8)
    }
}

/// Where the app keeps the last glance for its widget: `glance.json` in the App Group both share. The group is named
/// after the app as it was installed (iloader and SideStore both make it `group.` + the installed app's bundle id,
/// which gets a team suffix), so it is worked out here, never written in: from the app, its own bundle id; from the
/// widget (`<app>.widget`), its bundle id without its last part. Nil when the install gave no group (the widget then
/// asks to open the app).
public enum GlanceStore {
    public static func groupCandidates(bundleId: String) -> [String] {
        var candidates = ["group.\(bundleId)"]
        if bundleId.hasSuffix(".widget") {
            candidates.insert("group.\(bundleId.dropLast(".widget".count))", at: 0)
        }
        return candidates
    }

    static func file() -> URL? {
        let bundleId = Bundle.main.bundleIdentifier ?? "app.ompapp.client"
        for group in groupCandidates(bundleId: bundleId) {
            if let folder = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) {
                return folder.appendingPathComponent("glance.json")
            }
        }
        return nil
    }

    public static func save(_ glance: Glance) {
        guard let file = file(), let data = try? JSONEncoder().encode(glance) else { return }
        try? data.write(to: file, options: .atomic)
    }

    public static func load() -> Glance? {
        guard let file = file(), let data = try? Data(contentsOf: file) else { return nil }
        return try? JSONDecoder().decode(Glance.self, from: data)
    }
}
