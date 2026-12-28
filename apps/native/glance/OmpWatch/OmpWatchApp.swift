import os
import SwiftUI
import WatchConnectivity

/// What the watch did with the iPhone, in the system log (`subsystem:omp.watch`): the simulator check reads it.
private let log = Logger(subsystem: "omp.watch", category: "phone")

/// omp on the Apple Watch (#112 glance): what waits on the person and their open threads, and what they can do about
/// them: answer a question, write in a thread, ask the main chat something new, close or reopen a thread. The watch has
/// no key of its own: every request goes to the iPhone app (`GlanceRelay.swift`), which carries it out on the paired
/// server and answers with the glance after it. Without the iPhone in reach it shows the last glance it was sent.
@main
struct OmpWatchApp: App {
    @StateObject private var phone = PhoneLink()

    var body: some Scene {
        WindowGroup {
            WatchHomeView(glance: phone.glance, status: phone.status, phoneReachable: phone.reachable,
                          actions: phone.actions)
        }
    }
}

@MainActor
final class PhoneLink: NSObject, ObservableObject, WCSessionDelegate {
    @Published var glance: Glance
    @Published var status: WatchStatus = .idle
    @Published var reachable = false

    private static let kept = "glance"
    /// The simulator check's request (`apps/ios/scripts/sim-check.ts`): sent once the iPhone is reachable, its reply
    /// written to `Documents/test-reply.json` for the check to read.
    private var testRequest: WatchRequest?
    /// `-omp-demo`: the demo glance, for screenshots.
    private let demo: Bool

    override init() {
        let arguments = ProcessInfo.processInfo.arguments
        demo = arguments.contains("-omp-demo")
        if demo {
            glance = .demo
        } else if let data = UserDefaults.standard.data(forKey: Self.kept),
                  let kept = try? JSONDecoder().decode(Glance.self, from: data) {
            glance = kept
        } else {
            glance = .empty
        }
        if let at = arguments.firstIndex(of: "-omp-test-request"), at + 1 < arguments.count,
           let data = Data(base64Encoded: arguments[at + 1]) {
            testRequest = try? JSONDecoder().decode(WatchRequest.self, from: data)
        }
        super.init()
        if WCSession.isSupported() {
            WCSession.default.delegate = self
            WCSession.default.activate()
        }
    }

    var actions: WatchActions {
        WatchActions(
            refresh: { [weak self] in self?.send(.refresh, done: "Up to date") },
            answer: { [weak self] question, picked, typed in
                self?.send(.answer(thread: question.thread, ask: question.ask, questionId: question.questionId,
                                   picked: picked, typed: typed), done: "Answer sent")
            },
            message: { [weak self] thread, text in self?.send(.message(thread: thread.id, text: text), done: "Sent") },
            ask: { [weak self] text in self?.send(.ask(text: text), done: "Asked the main chat") },
            setState: { [weak self] thread, open in
                self?.send(.setState(thread: thread.id, open: open), done: open ? "Reopened" : "Closed")
            })
    }

    func send(_ request: WatchRequest, done: String, recordAs file: String? = nil) {
        guard !demo else { return }
        let session = WCSession.default
        guard session.activationState == .activated, session.isReachable else {
            log.notice("not sent: activation \(session.activationState.rawValue), reachable \(session.isReachable)")
            if let file { Self.record(Data(#"{"ok":false,"problem":"iPhone not reachable"}"#.utf8), as: file) }
            status = .failed("iPhone not reachable: open Lantern Bay on it and try again.")
            return
        }
        guard let data = try? JSONEncoder().encode(request) else { return }
        log.notice("sending \(data.count) bytes")
        status = .sending
        session.sendMessageData(data, replyHandler: { replyData in
            let reply = try? JSONDecoder().decode(WatchReply.self, from: replyData)
            log.notice("reply: ok \(reply?.ok ?? false), problem \(reply?.problem ?? "none", privacy: .public)")
            Task { @MainActor in
                if let file { Self.record(replyData, as: file) }
                guard let reply else {
                    self.status = .failed("The iPhone answered something the watch does not read: update both.")
                    return
                }
                if let glance = reply.glance { self.keep(glance) }
                self.status = reply.ok ? .done(done) : .failed(reply.problem ?? "It did not go through.")
            }
        }, errorHandler: { error in
            log.notice("send failed: \(error.localizedDescription, privacy: .public)")
            Task { @MainActor in
                if let file { Self.record(Data(#"{"ok":false,"problem":"\#(error.localizedDescription)"}"#.utf8), as: file) }
                self.status = .failed("Not sent: \(error.localizedDescription)")
            }
        })
    }

    private func keep(_ glance: Glance) {
        // A glance older than the one shown (an application context sent before a reply) is not shown over it.
        guard glance.at >= self.glance.at || self.glance.at == 0 else { return }
        self.glance = glance
        if let data = try? JSONEncoder().encode(glance) { UserDefaults.standard.set(data, forKey: Self.kept) }
    }

    private static func record(_ data: Data, as name: String) {
        guard let folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return }
        try? data.write(to: folder.appendingPathComponent(name), options: .atomic)
    }

    /// Once the iPhone can be reached: the test request when there is one, else a fresh glance.
    private func reached() {
        reachable = WCSession.default.isReachable
        log.notice("activation \(WCSession.default.activationState.rawValue), reachable \(self.reachable)")
        guard reachable else { return }
        if let request = testRequest {
            testRequest = nil
            send(request, done: "Done", recordAs: "test-reply.json")
        } else if !demo, status == .idle {
            send(.refresh, done: "Up to date")
        }
    }

    // MARK: WCSessionDelegate

    nonisolated func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        let context = session.receivedApplicationContext["glance"] as? Data
        Task { @MainActor in
            if let context, let glance = try? JSONDecoder().decode(Glance.self, from: context), !self.demo { self.keep(glance) }
            self.reached()
        }
    }

    nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
        Task { @MainActor in self.reached() }
    }

    nonisolated func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
        guard let data = applicationContext["glance"] as? Data else { return }
        Task { @MainActor in
            if let glance = try? JSONDecoder().decode(Glance.self, from: data), !self.demo { self.keep(glance) }
        }
    }
}
