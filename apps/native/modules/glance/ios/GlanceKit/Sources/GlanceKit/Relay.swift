import Foundation

/// What the watch asks the iPhone to do, sent over WatchConnectivity as JSON (`sendMessageData`).
public enum WatchRequest: Codable, Equatable, Sendable {
    /// Read the server again and send the glance back.
    case refresh
    /// Answer one question: options picked, or words said (dictation, Scribble); the ask's answers go at once.
    case answer(thread: String, ask: String, questionId: String, picked: [String], typed: String?)
    /// Write in a thread: kept, and sent to its chat.
    case message(thread: String, text: String)
    /// Something new for the main chat: a thread of its own, as Workbench's message box opens one.
    case ask(text: String)
    /// Close a thread, or open it again.
    case setState(thread: String, open: Bool)
}

/// The iPhone's answer: done or why not, and the glance after it.
public struct WatchReply: Codable, Equatable, Sendable {
    public var ok: Bool
    public var problem: String?
    public var glance: Glance?
    public init(ok: Bool, problem: String? = nil, glance: Glance? = nil) {
        self.ok = ok
        self.problem = problem
        self.glance = glance
    }
}

/// What a request needs from the server; `ServerConnection` in the app, a stand-in in tests.
public protocol ServerCalls: Sendable {
    func call(_ port: String, _ method: String, _ args: [String: Any]) async throws -> Data
}

extension ServerConnection: ServerCalls {
    public func call(_ port: String, _ method: String, _ args: [String: Any]) async throws -> Data {
        try await request(port, method, args)
    }
}

/// The watch's requests carried out on the server, and the glance read after: shared by the iPhone app's relay (for
/// the watch) and the widget's refresh, and tested against a throwaway server.
public enum Relay {
    static let threads = "A0.threads"
    /// Timelines read for the glance's questions, newest threads with questions first.
    static let readsMax = 8

    /// Carries out `request`, then reads the glance; a failure says why in the reply.
    public static func handle(_ request: WatchRequest, on server: ServerCalls, now: @Sendable () -> Date = Date.init) async -> WatchReply {
        do {
            try await perform(request, on: server)
            return WatchReply(ok: true, glance: try await glance(from: server, at: now()))
        } catch let problem as ServerProblem {
            return WatchReply(ok: false, problem: problem.description)
        } catch {
            return WatchReply(ok: false, problem: "\(error)")
        }
    }

    static func perform(_ request: WatchRequest, on server: ServerCalls) async throws {
        switch request {
        case .refresh:
            return
        case let .answer(thread, ask, questionId, picked, typed):
            var answer: [String: Any] = ["picked": picked, "skipped": false]
            if let typed, !typed.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { answer["typed"] = typed }
            guard !picked.isEmpty || answer["typed"] != nil else { throw ServerProblem("Pick an option or say an answer.") }
            // The server sends an ask's answers to its chat by itself once every question has one (as the page does);
            // a question still open in the ask shows on the watch, answered the same way.
            _ = try await server.call(threads, "answer", ["id": thread, "ask": ask, "questionId": questionId, "answer": answer])
        case let .message(thread, text):
            let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !words.isEmpty else { throw ServerProblem("Say something to send.") }
            _ = try await server.call(threads, "message", ["id": thread, "text": words])
        case let .ask(text):
            guard let made = threadFromMessage(text) else { throw ServerProblem("Say something to ask.") }
            // Unsorted, as the page's message box opens one: the chat that takes it up gives it its kind.
            _ = try await server.call(threads, "open", [
                "title": made.title, "kind": "new", "text": made.text, "to": ["kind": "main"],
            ])
        case let .setState(thread, open):
            _ = try await server.call(threads, "setState", ["id": thread, "state": open ? "open" : "closed"])
        }
    }

    /// The glance from the server's own answer for it (`A0.threads.glance`: the open threads and only the questions of
    /// those asking, one small answer); from an older server, the list and the timelines of its threads with questions
    /// open. The list and timelines were 39 MB in a day, uncompressed, over the owner's phone link from China.
    public static func glance(from server: ServerCalls, at: Date) async throws -> Glance {
        if let data = try? await server.call(threads, "glance", [:]),
           let answer = try? JSONDecoder().decode(ServerGlance.self, from: data) {
            return Glance.build(list: answer.list, reads: answer.reads, at: at)
        }
        let list = try JSONDecoder().decode(
            ServerThreadList.self, from: try await server.call(threads, "list", ["closed": "recent"]))
        var reads: [String: ServerThreadRead] = [:]
        let asking = list.threads
            .filter { $0.state == "open" && $0.unanswered > 0 }
            .sorted { $0.updatedAt > $1.updatedAt }
            .prefix(readsMax)
        for summary in asking {
            let data = try await server.call(threads, "read", ["id": summary.id])
            reads[summary.id] = try? JSONDecoder().decode(ServerThreadRead.self, from: data)
        }
        return Glance.build(list: list, reads: reads, at: at)
    }
}
