import Foundation
import CryptoKit
import Capacitor
import UIKit

/// The server's pages, taken when they differ from the app's own (#112). The app carries the pages of its release; the
/// server it pairs with updates more often, and its answers can stop fitting older pages. So the page asks the native
/// side to download the server's build (`/app-pages.json` lists every file with its SHA-256), checks each file, and
/// keeps the build whole in Capacitor's snapshots folder, where Capacitor itself opens a persisted build at launch.
/// A build that needs a newer app (`<meta name="omp-app-native">` above `nativeLevel`) is never taken. A switched-to build
/// that does not confirm its start within `confirmWithin` is dropped for the app's own pages.
enum OmpPages {
    /// What this app's native side offers the page; pages that need more say so in their index.html.
    static let nativeLevel = 1
    static let confirmWithin: TimeInterval = 30
    private static let pendingKey = "app.ompapp.client.pages.pending"
    /// Builds that were opened and never confirmed their start: not taken again.
    private static let failedKey = "app.ompapp.client.pages.failed"

    struct Listed: Decodable {
        struct File: Decodable {
            let path: String
            let size: Int
            let sha256: String
        }
        let build: String
        let files: [File]
    }

    struct Refused: LocalizedError {
        let errorDescription: String?
        init(_ text: String) { errorDescription = text }
    }

    /// Where Capacitor looks for a persisted build (`CAPBridgeViewController.instanceDescriptor`).
    static var snapshots: URL {
        let library = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0]
        return library.appendingPathComponent("NoCloud", isDirectory: true)
            .appendingPathComponent("ionic_built_snapshots", isDirectory: true)
    }

    /// A build's folder: named after its entry script's hash (`/assets/index-AbC_12.js` → `pages-AbC_12`).
    static func folder(of build: String) throws -> URL {
        guard let match = build.range(of: #"index-[A-Za-z0-9_-]+(?=\.js$)"#, options: .regularExpression) else {
            throw Refused("the server's build has no entry script")
        }
        let hash = String(build[match].dropFirst("index-".count))
        return snapshots.appendingPathComponent("pages-" + hash, isDirectory: true)
    }

    private static let complete = ".complete"

    static func isComplete(_ folder: URL) -> Bool {
        FileManager.default.fileExists(atPath: folder.appendingPathComponent(complete).path)
    }

    /// Downloads the server's build unless it is the one running or kept already: "same", "staged", "unlisted" (a server
    /// older than this feature lists none), or throws why not.
    static func take(origin: URL, running: String) async throws -> (state: String, build: String) {
        let (data, response) = try await URLSession.shared.data(from: origin.appendingPathComponent("app-pages.json"))
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { return ("unlisted", "") }
        let listed = try JSONDecoder().decode(Listed.self, from: data)
        if listed.build == running { return ("same", listed.build) }
        let target = try folder(of: listed.build)
        // A build is refused once it failed to start twice: one miss can be the app's, not the build's.
        if (UserDefaults.standard.stringArray(forKey: failedKey) ?? []).filter({ $0 == target.lastPathComponent }).count >= 2 {
            throw Refused("the server's pages did not start in this app")
        }
        if isComplete(target) { return ("staged", listed.build) }
        let files = FileManager.default
        let partial = target.appendingPathExtension("partial")
        try? files.removeItem(at: partial)
        try files.createDirectory(at: partial, withIntermediateDirectories: true)
        do {
            for file in listed.files {
                let parts = file.path.split(separator: "/")
                guard !file.path.hasPrefix("/"), !parts.isEmpty, !parts.contains(where: { $0 == ".." || $0 == "." }) else {
                    throw Refused("the server listed a file outside its pages: \(file.path)")
                }
                let (bytes, answer) = try await URLSession.shared.data(from: origin.appendingPathComponent(file.path))
                guard (answer as? HTTPURLResponse)?.statusCode == 200 else {
                    throw Refused("\(file.path): the server answered \((answer as? HTTPURLResponse)?.statusCode ?? 0)")
                }
                let hash = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
                guard bytes.count == file.size, hash == file.sha256 else {
                    throw Refused("\(file.path) did not arrive whole")
                }
                let place = partial.appendingPathComponent(file.path)
                try files.createDirectory(at: place.deletingLastPathComponent(), withIntermediateDirectories: true)
                try bytes.write(to: place, options: .atomic)
            }
            let index = (try? String(contentsOf: partial.appendingPathComponent("index.html"), encoding: .utf8)) ?? ""
            guard !index.isEmpty else { throw Refused("the server's pages have no index.html") }
            if let needed = nativeLevelNeeded(by: index), needed > nativeLevel {
                throw Refused("the server's pages need a newer iPhone app")
            }
            try Data().write(to: partial.appendingPathComponent(complete))
            try? files.removeItem(at: target)
            try files.moveItem(at: partial, to: target)
            return ("staged", listed.build)
        } catch {
            try? files.removeItem(at: partial)
            throw error
        }
    }

    static func nativeLevelNeeded(by index: String) -> Int? {
        guard let match = index.range(of: #"name="omp-app-native" content="[0-9]+""#, options: .regularExpression) else {
            return nil
        }
        return Int(String(index[match].filter(\.isNumber)))
    }

    /// Opens a kept build now and at every launch; it must confirm its start, or the app's own pages come back.
    static func use(build: String, in bridge: CAPBridgeProtocol?) throws {
        let target = try folder(of: build)
        guard isComplete(target) else { throw Refused("that build is not downloaded") }
        KeyValueStore.standard["serverBasePath"] = target.path
        UserDefaults.standard.set(target.lastPathComponent, forKey: pendingKey)
        DispatchQueue.main.async {
            (bridge?.viewController as? CAPBridgeViewController)?.setServerBasePath(path: target.path)
        }
        watch(bridge)
    }

    /// The running pages started: they stay, and every other kept build goes.
    static func confirm() {
        UserDefaults.standard.removeObject(forKey: pendingKey)
        let current = KeyValueStore.standard["serverBasePath", as: String.self].map { URL(fileURLWithPath: $0).lastPathComponent }
        let kept = (try? FileManager.default.contentsOfDirectory(at: snapshots, includingPropertiesForKeys: nil)) ?? []
        for folder in kept where folder.lastPathComponent != current {
            try? FileManager.default.removeItem(at: folder)
        }
    }

    /// At launch: a build switched to that has not confirmed a start yet gets `confirmWithin` to do so.
    static func launched(_ bridge: CAPBridgeProtocol?) {
        if UserDefaults.standard.string(forKey: pendingKey) != nil { watch(bridge) }
    }

    /// The switched-to build gets `confirmWithin` of the app on screen to confirm its start. A dispatch deadline runs on
    /// while iOS has the app suspended (switched away, screen locked) and fires at once when it comes back, which failed
    /// builds that were fine (2026-12-01): a deadline that comes while the app is not active waits for it again.
    private static func watch(_ bridge: CAPBridgeProtocol?) {
        DispatchQueue.main.asyncAfter(deadline: .now() + confirmWithin) {
            guard let pending = UserDefaults.standard.string(forKey: pendingKey) else { return }
            guard UIApplication.shared.applicationState == .active else {
                watch(bridge)
                return
            }
            let failed = UserDefaults.standard.stringArray(forKey: failedKey) ?? []
            UserDefaults.standard.set(Array((failed + [pending]).suffix(20)), forKey: failedKey)
            try? FileManager.default.removeItem(at: snapshots.appendingPathComponent(pending, isDirectory: true))
            revert(bridge)
        }
    }

    /// Back to the pages the app was installed with.
    static func revert(_ bridge: CAPBridgeProtocol?) {
        UserDefaults.standard.removeObject(forKey: pendingKey)
        KeyValueStore.standard["serverBasePath"] = nil as String?
        guard let own = Bundle.main.url(forResource: "public", withExtension: nil) else { return }
        (bridge?.viewController as? CAPBridgeViewController)?.setServerBasePath(path: own.path)
    }
}

extension OmpVaultPlugin {
    /// `{ origin, running }` → `{ state: "same" | "staged" | "failed", build?, reason? }`; never rejects.
    @objc func takePages(_ call: CAPPluginCall) {
        guard let text = call.getString("origin"), let origin = URL(string: text), let running = call.getString("running") else {
            call.reject("An address and the running build are needed")
            return
        }
        Task {
            do {
                let taken = try await OmpPages.take(origin: origin, running: running)
                call.resolve(["state": taken.state, "build": taken.build])
            } catch {
                call.resolve(["state": "failed", "reason": error.localizedDescription])
            }
        }
    }

    @objc func openPages(_ call: CAPPluginCall) {
        guard let build = call.getString("build") else {
            call.reject("A build is needed")
            return
        }
        do {
            try OmpPages.use(build: build, in: bridge)
            call.resolve()
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc func confirmPages(_ call: CAPPluginCall) {
        OmpPages.confirm()
        call.resolve()
    }
}
