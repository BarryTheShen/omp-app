import Foundation
import Security
import Capacitor

/// The paired server's address and the device key it gave the app, kept in the iPhone's Keychain (#112). The key opens
/// the app's connection to that server; it stays on this phone only (`ThisDeviceOnly`), survives app updates and
/// signature refreshes with the same Apple ID, and is readable once the phone was unlocked after a restart.
@objc(OmpVaultPlugin)
public class OmpVaultPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "OmpVaultPlugin"
    public let jsName = "OmpVault"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "get", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "set", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "forgetKey", returnType: CAPPluginReturnPromise),
        // The server's pages (OmpPages.swift).
        CAPPluginMethod(name: "takePages", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openPages", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "confirmPages", returnType: CAPPluginReturnPromise),
        // Files the page makes, through the share sheet (OmpFiles.swift).
        CAPPluginMethod(name: "shareFile", returnType: CAPPluginReturnPromise),
        // The widget and the watch (WatchRelay.swift in the app).
        CAPPluginMethod(name: "refreshGlance", returnType: CAPPluginReturnPromise)
    ]

    override public func load() {
        OmpPages.launched(bridge)
        // A tap on the widget (or a link) opens omp app at `ompapp://thread/<id>?chat=<chat>`: the page shows that thread.
        NotificationCenter.default.addObserver(forName: .capacitorOpenURL, object: nil, queue: .main) { [weak self] note in
            guard let url = (note.object as? [String: Any])?["url"] as? URL, url.scheme == "ompapp", url.host == "thread",
                  let id = url.pathComponents.dropFirst().first else { return }
            let chat = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "chat" }?.value
            var data: [String: Any] = ["thread": id]
            if let chat { data["chat"] = chat }
            self?.notifyListeners("openThread", data: data, retainUntilConsumed: true)
        }
    }

    /// Workbench's list changed on the page: the app's native side reads the glance again for the widget and the watch.
    @objc func refreshGlance(_ call: CAPPluginCall) {
        NotificationCenter.default.post(name: Notification.Name("app.ompapp.glance.refresh"), object: nil)
        call.resolve()
    }

    private let service = "app.ompapp.client.server"
    private let originAccount = "origin"
    private let keyAccount = "key"

    @objc func get(_ call: CAPPluginCall) {
        var result: [String: Any] = [:]
        if let origin = read(originAccount) { result["origin"] = origin }
        if let key = read(keyAccount) { result["key"] = key }
        call.resolve(result)
    }

    @objc func set(_ call: CAPPluginCall) {
        guard let origin = call.getString("origin"), let key = call.getString("key"),
              !origin.isEmpty, !key.isEmpty else {
            call.reject("An address and a key are needed")
            return
        }
        let status = write(originAccount, origin)
        let keyStatus = status == errSecSuccess ? write(keyAccount, key) : status
        guard keyStatus == errSecSuccess else {
            // iOS's own words for the refusal, with its code (-34018: the app has no Keychain rights).
            let why = (SecCopyErrorMessageString(keyStatus, nil) as String?) ?? "error"
            call.reject("the Keychain refused them (\(why), \(keyStatus))")
            return
        }
        call.resolve()
    }

    @objc func forgetKey(_ call: CAPPluginCall) {
        remove(keyAccount)
        call.resolve()
    }

    private func query(_ account: String) -> [String: Any] {
        return [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account
        ]
    }

    private func read(_ account: String) -> String? {
        var request = query(account)
        request[kSecReturnData as String] = true
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        var found: AnyObject?
        guard SecItemCopyMatching(request as CFDictionary, &found) == errSecSuccess,
              let data = found as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private func write(_ account: String, _ value: String) -> OSStatus {
        remove(account)
        var item = query(account)
        item[kSecValueData as String] = Data(value.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(item as CFDictionary, nil)
    }

    private func remove(_ account: String) {
        SecItemDelete(query(account) as CFDictionary)
    }
}
