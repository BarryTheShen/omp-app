import Foundation

/// A failure in words the watch can show.
public struct ServerProblem: Error, Equatable, Sendable, CustomStringConvertible {
    public let description: String
    /// The device was removed on the server: the app must pair again.
    public let unpaired: Bool
    public init(_ description: String, unpaired: Bool = false) {
        self.description = description
        self.unpaired = unpaired
    }
}

/// The iPhone app's own connection to the paired server, as its page makes one (`@omp-app/client`): the app's
/// WebSocket at `/ws`, signed in by the device key in the `Sec-WebSocket-Protocol` header (`omp-app`, then
/// `omp-app.device.<key>`), from the server's own origin (`https://host`, as the app's own socket sends: the server lets
/// in no other page from afar; `capacitor://localhost`, the Capacitor app's, went with it on 2026-12-09).
/// A `hello` names the protocol; the server's `welcome` opens it; each `call` is answered by a `result` with its id.
/// Used for the watch's requests and the widget's glance, with or without the app's page.
public final class ServerConnection: @unchecked Sendable {
    /// The `Origin` a connection to `server` sends: its scheme, host and any port, nothing after.
    static func originHeader(for server: URL) -> String? {
        guard let scheme = server.scheme, let host = server.host else { return nil }
        return server.port.map { "\(scheme)://\(host):\($0)" } ?? "\(scheme)://\(host)"
    }
    static let appProtocol = "omp-app/1"

    private let task: URLSessionWebSocketTask
    private let session: URLSession
    private let events: SocketEvents
    private var next = 0

    /// Opens the connection and waits for the server's welcome (within `timeout` seconds).
    public static func open(origin: URL, key: String, timeout: TimeInterval = 15) async throws -> ServerConnection {
        var parts = URLComponents(url: origin, resolvingAgainstBaseURL: false)
        parts?.scheme = origin.scheme == "https" ? "wss" : "ws"
        parts?.path = "/ws"
        guard let url = parts?.url else { throw ServerProblem("The server's address is not valid.") }
        var request = URLRequest(url: url, timeoutInterval: timeout)
        guard let header = originHeader(for: origin) else { throw ServerProblem("The server's address is not valid.") }
        request.setValue(header, forHTTPHeaderField: "Origin")
        request.setValue("omp-app, omp-app.device.\(key)", forHTTPHeaderField: "Sec-WebSocket-Protocol")
        let events = SocketEvents()
        let session = URLSession(configuration: .ephemeral, delegate: events, delegateQueue: nil)
        let task = session.webSocketTask(with: request)
        let connection = ServerConnection(task: task, session: session, events: events)
        task.resume()
        // The hello and the welcome within `timeout`: a server that refuses the key closes at once (4401, said by
        // `closed`), one that never answers is given up on. The receive is waiting before the hello goes, so a close
        // that comes right after the handshake (the server refuses at once) meets a receive (run 6 waited out 15 s).
        try await connection.within(timeout) {
            async let welcome: Void = connection.welcome()
            try await connection.send([
                "type": "hello",
                "protocols": [appProtocol],
                "client": ["name": "omp-app-ios-native", "version": "1"],
            ])
            try await welcome
        }
        return connection
    }

    /// Frames until the server's welcome.
    private func welcome() async throws {
        while true {
            let frame = try await receive()
            if frame["type"] as? String == "welcome" { return }
        }
    }

    private init(task: URLSessionWebSocketTask, session: URLSession, events: SocketEvents) {
        self.task = task
        self.session = session
        self.events = events
    }

    /// Calls `port.method` with `args` and returns its value as JSON data (for a `Decodable`).
    public func request(_ port: String, _ method: String, _ args: [String: Any], timeout: TimeInterval = 20) async throws -> Data {
        next += 1
        let id = "native-\(next)"
        try await send(["type": "call", "id": id, "port": port, "method": method, "args": args])
        return try await within(timeout) {
            while true {
                let frame = try await self.receive()
                guard frame["type"] as? String == "result", frame["id"] as? String == id else { continue }
                if frame["ok"] as? Bool == true {
                    return try JSONSerialization.data(withJSONObject: frame["value"] ?? NSNull(), options: [.fragmentsAllowed])
                }
                let error = frame["error"] as? [String: Any]
                throw ServerProblem((error?["message"] as? String) ?? "The server refused it.")
            }
        }
    }

    public func request<T: Decodable>(_ port: String, _ method: String, _ args: [String: Any], as: T.Type) async throws -> T {
        try JSONDecoder().decode(T.self, from: try await request(port, method, args))
    }

    public func close() {
        task.cancel(with: .normalClosure, reason: nil)
        session.invalidateAndCancel()
    }

    private func send(_ frame: [String: Any]) async throws {
        let data = try JSONSerialization.data(withJSONObject: frame)
        do {
            try await task.send(.string(String(decoding: data, as: UTF8.self)))
        } catch {
            throw closed(error)
        }
    }

    private func receive() async throws -> [String: Any] {
        let message: URLSessionWebSocketTask.Message
        do {
            message = try await task.receive()
        } catch {
            throw closed(error)
        }
        let data: Data
        switch message {
        case .string(let text): data = Data(text.utf8)
        case .data(let bytes): data = bytes
        @unknown default: return [:]
        }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
    }

    /// The server's reason for a closed connection, in words: 4401 "not paired" means the key was removed.
    private func closed(_ error: Error?) -> ServerProblem {
        let ended = events.ended
        let code = ended?.code ?? task.closeCode.rawValue
        let reason = ended?.reason ?? task.closeReason.map { String(decoding: $0, as: UTF8.self) } ?? ""
        if code == 4401 {
            return ServerProblem(
                reason == "not paired" ? "This iPhone is no longer paired with the server." : "The server refused this iPhone's key.",
                unpaired: true)
        }
        if code == 4403 { return ServerProblem("The server does not take connections from this app.") }
        let why = error?.localizedDescription ?? ended?.failure ?? "the connection closed"
        return ServerProblem("Could not reach your server: \(why)")
    }

    /// `work` within `seconds`, ended at once when the server closes the socket. The socket's own waits do not end
    /// when their task is cancelled, nor always when the server closes it (a `receive` waited out its 15 s after the
    /// server's 4401 in the simulator, and the session's delegate heard nothing either, 2026-12-01), and a task group
    /// waits for every task it started: so a close seen by the delegate, or on the socket itself (its close code, or a
    /// state other than running), ends the wait with the server's reason, and a wait that runs out closes the socket,
    /// which ends them, and the connection with it.
    private func within<T: Sendable>(_ seconds: TimeInterval, _ work: @escaping @Sendable () async throws -> T) async throws -> T {
        let task = self.task
        return try await withThrowingTaskGroup(of: T.self) { group in
            group.addTask { try await work() }
            group.addTask {
                try await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
                task.cancel(with: .goingAway, reason: nil)
                throw ServerProblem("Your server did not answer in \(Int(seconds)) seconds.")
            }
            group.addTask { [self] in
                while events.ended == nil && task.closeCode == .invalid && task.state == .running {
                    try await Task.sleep(nanoseconds: 50_000_000)
                }
                let problem = closed(nil)
                task.cancel()
                throw problem
            }
            defer { group.cancelAll() }
            guard let first = try await group.next() else { throw ServerProblem("No answer.") }
            return first
        }
    }
}

/// What the session hears of its socket's end: the server's close (code and reason) or a failed connection.
final class SocketEvents: NSObject, URLSessionWebSocketDelegate, @unchecked Sendable {
    struct Ended: Sendable {
        let code: Int
        let reason: String
        let failure: String?
    }

    private let lock = NSLock()
    private var end: Ended?

    var ended: Ended? {
        lock.lock()
        defer { lock.unlock() }
        return end
    }

    private func record(_ ended: Ended) {
        lock.lock()
        if end == nil { end = ended }
        lock.unlock()
    }

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask,
                    didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
        record(Ended(code: closeCode.rawValue, reason: reason.map { String(decoding: $0, as: UTF8.self) } ?? "", failure: nil))
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        let code = (task as? URLSessionWebSocketTask)?.closeCode.rawValue ?? 0
        let reason = (task as? URLSessionWebSocketTask)?.closeReason.map { String(decoding: $0, as: UTF8.self) } ?? ""
        record(Ended(code: code, reason: reason, failure: error?.localizedDescription ?? "the connection closed"))
    }
}
