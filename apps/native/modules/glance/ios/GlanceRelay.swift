import ExpoModulesCore
import Foundation
import os
import UIKit
import WatchConnectivity
import WidgetKit

/// What the iPhone app did for the watch, in the system log (`subsystem:omp.watch`): the simulator check reads it.
private let relayLog = Logger(subsystem: "omp.watch", category: "relay")

/// The iPhone app's native side for the watch and the widget (#112 glance). The watch's requests arrive through
/// WatchConnectivity (iOS wakes the app in the background for them, so the page need not be open); each is carried out
/// on the paired server with the app's own key (`ServerConnection`, `Relay`), and answered with the glance after it.
/// Every glance read is kept for the widget (`GlanceStore`) and sent to the watch as its context. Started at launch
/// (`GlanceAppDelegateSubscriber`), before any window, so a background launch for the watch has it.
final class GlanceRelay: NSObject, WCSessionDelegate {
    static let shared = GlanceRelay()

    private var refreshing = false
    private var again = false

    func start() {
        if WCSession.isSupported() {
            WCSession.default.delegate = self
            WCSession.default.activate()
        }
        // The app reads it again when it comes to the front, and the JavaScript side asks when Workbench changed
        // (`GlanceModule.refresh`).
        NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            self?.refresh()
        }
    }

    /// Reads the glance again and passes it on; one read at a time, and one more after it when asked meanwhile.
    func refresh() {
        if refreshing {
            again = true
            return
        }
        refreshing = true
        Task {
            _ = await self.run(.refresh)
            await MainActor.run {
                self.refreshing = false
                if self.again {
                    self.again = false
                    self.refresh()
                }
            }
        }
    }

    /// Carries out one request on the paired server, inside a background task (the app may have been woken for it).
    private func run(_ request: WatchRequest) async -> WatchReply {
        let task = await MainActor.run { UIApplication.shared.beginBackgroundTask(withName: "omp watch request") }
        defer { Task { @MainActor in UIApplication.shared.endBackgroundTask(task) } }
        guard let paired = PairedServer.read() else {
            GlanceStore.clear()
            WidgetCenter.shared.reloadAllTimelines()
            return WatchReply(ok: false, problem: "Pair Lantern Bay on your iPhone first.")
        }
        let reply: WatchReply
        do {
            let server = try await ServerConnection.open(origin: paired.origin, key: paired.key)
            defer { server.close() }
            reply = await Relay.handle(request, on: server)
        } catch let problem as ServerProblem {
            reply = WatchReply(ok: false, problem: problem.description)
        } catch {
            reply = WatchReply(ok: false, problem: "Could not reach your server: \(error.localizedDescription)")
        }
        if let glance = reply.glance { publish(glance) }
        return reply
    }

    private func publish(_ glance: Glance) {
        GlanceStore.save(glance)
        WidgetCenter.shared.reloadAllTimelines()
        guard WCSession.isSupported(), WCSession.default.activationState == .activated,
              WCSession.default.isPaired, WCSession.default.isWatchAppInstalled,
              let data = try? JSONEncoder().encode(glance) else { return }
        try? WCSession.default.updateApplicationContext(["glance": data])
    }

    // MARK: WCSessionDelegate

    func session(_ session: WCSession, didReceiveMessageData messageData: Data, replyHandler: @escaping (Data) -> Void) {
        guard let request = try? JSONDecoder().decode(WatchRequest.self, from: messageData) else {
            relayLog.notice("a watch request it could not read (\(messageData.count) bytes)")
            replyHandler((try? JSONEncoder().encode(WatchReply(ok: false, problem: "The iPhone app did not understand the watch: update both."))) ?? Data())
            return
        }
        relayLog.notice("watch request \(String(describing: request), privacy: .public)")
        Task {
            let reply = await self.run(request)
            relayLog.notice("reply to the watch: ok \(reply.ok), problem \(reply.problem ?? "none", privacy: .public)")
            replyHandler((try? JSONEncoder().encode(reply)) ?? Data())
        }
    }

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        if activationState == .activated, let glance = GlanceStore.load() { publish(glance) }
    }

    func sessionDidBecomeInactive(_ session: WCSession) {}

    func sessionDidDeactivate(_ session: WCSession) {
        // A watch switched: talk to the new one.
        WCSession.default.activate()
    }
}

/// Starts the relay as the app launches, before any window (a background launch for the watch needs it too).
public class GlanceAppDelegateSubscriber: ExpoAppDelegateSubscriber {
    public func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        GlanceRelay.shared.start()
        return true
    }
}

public class GlanceModule: Module {
    public func definition() -> ModuleDefinition {
        Name("Glance")

        /// Workbench changed: read the glance again for the widget and the watch.
        Function("refresh") {
            DispatchQueue.main.async { GlanceRelay.shared.refresh() }
        }
    }
}
