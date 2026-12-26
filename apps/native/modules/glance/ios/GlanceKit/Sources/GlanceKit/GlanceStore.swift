import Foundation
import Security

/// The paired server the iPhone app keeps in its Keychain, read by the app's native side for the watch and the widget:
/// the React Native app's (`src/saved.ts`, through expo-secure-store: one JSON item `{origin, deviceId, key}`), or the
/// earlier Capacitor app's (`OmpVault`, `apps/ios/plugins/omp-vault`: one item per field).
public enum PairedServer {
    static let service = "app.ompapp.client.server"
    /// expo-secure-store keeps an item made without authentication under `app:no-auth`, older ones under `app`.
    static let nativeServices = ["app:no-auth", "app"]
    static let nativeAccount = "omp-app.server"

    /// The address and the key, or nil before pairing (or once the key was dropped).
    public static func read() -> (origin: URL, key: String)? {
        for service in nativeServices {
            if let data = item(service: service, account: nativeAccount, generic: true), let found = parseSaved(data) {
                return found
            }
        }
        guard let origin = value("origin").flatMap(URL.init(string:)), let key = value("key"), !key.isEmpty else {
            return nil
        }
        return (origin, key)
    }

    /// The React Native app's saved server: its address (http or https, no trailing slash) and key, or nil.
    public static func parseSaved(_ data: Data) -> (origin: URL, key: String)? {
        guard let saved = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              var origin = saved["origin"] as? String, let key = saved["key"] as? String, !key.isEmpty,
              origin.hasPrefix("https://") || origin.hasPrefix("http://") else { return nil }
        if origin.hasSuffix("/") { origin.removeLast() }
        return URL(string: origin).map { ($0, key) }
    }

    private static func value(_ account: String) -> String? {
        item(service: service, account: account, generic: false).flatMap { String(data: $0, encoding: .utf8) }
    }

    private static func item(service: String, account: String, generic: Bool) -> Data? {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        if generic {
            // expo-secure-store names its items by both attributes, as data.
            query[kSecAttrAccount as String] = Data(account.utf8)
            query[kSecAttrGeneric as String] = Data(account.utf8)
        } else {
            query[kSecAttrAccount as String] = account
        }
        var found: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess else { return nil }
        return found as? Data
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

    /// Once the app is paired with no server: the widget shows nothing of that one any more.
    public static func clear() {
        guard let file = file() else { return }
        try? FileManager.default.removeItem(at: file)
    }

    public static func load() -> Glance? {
        guard let file = file(), let data = try? Data(contentsOf: file) else { return nil }
        return try? JSONDecoder().decode(Glance.self, from: data)
    }
}
