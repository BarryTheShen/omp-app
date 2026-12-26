import Foundation

/// What waits on the person across every chat's Workbench, as the widget and the watch show it: built on the iPhone
/// from the server's thread list (`A0.threads.list`) and the timelines of the threads with questions open
/// (`A0.threads.read`), then kept in the App Group (the widget) and sent to the watch.
public struct Glance: Codable, Equatable, Sendable {
    public static let version = 1
    /// Open threads kept: the widget's largest size shows 6, the watch scrolls.
    public static let threadsMax = 12
    /// Questions kept, waiting ones of the newest threads first.
    public static let questionsMax = 12

    public var v: Int
    /// When the server was read (milliseconds since 1970, as the server's times).
    public var at: Double
    /// Questions with no answer yet, over every thread.
    public var waiting: Int
    /// Open threads.
    public var open: Int
    public var threads: [GlanceThread]
    public var questions: [GlanceQuestion]

    public init(at: Double, waiting: Int, open: Int, threads: [GlanceThread], questions: [GlanceQuestion]) {
        self.v = Glance.version
        self.at = at
        self.waiting = waiting
        self.open = open
        self.threads = threads
        self.questions = questions
    }

    public static let empty = Glance(at: 0, waiting: 0, open: 0, threads: [], questions: [])

    /// How long ago it was read, in a person's words: "now", "5 min ago", "3 h ago", "2 days ago".
    public func age(now: Date = Date()) -> String {
        guard at > 0 else { return "never read" }
        let seconds = max(0, now.timeIntervalSince1970 - at / 1000)
        if seconds < 60 { return "now" }
        if seconds < 3600 { return "\(Int(seconds / 60)) min ago" }
        if seconds < 86_400 { return "\(Int(seconds / 3600)) h ago" }
        let days = Int(seconds / 86_400)
        return days == 1 ? "1 day ago" : "\(days) days ago"
    }

    /// Older than this, the widget and the watch say it is old rather than show it as current.
    public func isStale(now: Date = Date()) -> Bool {
        at > 0 && now.timeIntervalSince1970 - at / 1000 > 6 * 3600
    }
}

public struct GlanceThread: Codable, Equatable, Identifiable, Sendable {
    public var id: String
    /// The chat that owns it (null: none, the main chat takes it).
    public var chat: String?
    public var chatTitle: String?
    public var title: String
    /// bug, feature, task, question.
    public var kind: String
    public var state: String
    /// Its questions with no answer yet.
    public var waiting: Int
    public var done: Int?
    public var total: Int?
    public var updatedAt: Double
    /// The start of its latest entry with words.
    public var last: String?

    public init(id: String, chat: String?, chatTitle: String?, title: String, kind: String, state: String,
                waiting: Int, done: Int?, total: Int?, updatedAt: Double, last: String?) {
        self.id = id
        self.chat = chat
        self.chatTitle = chatTitle
        self.title = title
        self.kind = kind
        self.state = state
        self.waiting = waiting
        self.done = done
        self.total = total
        self.updatedAt = updatedAt
        self.last = last
    }

    /// "3/5", or nil without steps.
    public var steps: String? {
        guard let done, let total, total > 0 else { return nil }
        return "\(done)/\(total)"
    }

    /// The link that opens it in the iPhone app.
    public var link: URL {
        var parts = URLComponents()
        parts.scheme = "ompapp-native"
        parts.host = "thread"
        parts.path = "/\(id)"
        if let chat { parts.queryItems = [URLQueryItem(name: "chat", value: chat)] }
        return parts.url ?? URL(string: "ompapp-native://thread")!
    }
}

/// One unanswered question of an ask, with what answering it needs.
public struct GlanceQuestion: Codable, Equatable, Identifiable, Sendable {
    public var thread: String
    public var threadTitle: String
    /// The ask: the `question` entry's id.
    public var ask: String
    public var questionId: String
    public var question: String
    public var header: String?
    public var options: [String]
    /// The option the agent recommends, by its place.
    public var recommended: Int?
    public var multi: Bool

    public var id: String { "\(thread)/\(ask)/\(questionId)" }

    public init(thread: String, threadTitle: String, ask: String, questionId: String, question: String,
                header: String?, options: [String], recommended: Int?, multi: Bool) {
        self.thread = thread
        self.threadTitle = threadTitle
        self.ask = ask
        self.questionId = questionId
        self.question = question
        self.header = header
        self.options = options
        self.recommended = recommended
        self.multi = multi
    }
}

// MARK: - Built from the server's answers

/// The parts of `WorkThreadList` the glance reads (unknown fields are ignored, so newer servers decode).
public struct ServerThreadList: Decodable, Sendable {
    public struct Summary: Decodable, Sendable {
        public struct Progress: Decodable, Sendable { public var done: Int; public var total: Int }
        public struct Last: Decodable, Sendable { public var text: String }
        public var id: String
        public var title: String
        public var kind: String
        public var state: String
        public var owner: String?
        public var updatedAt: Double
        public var progress: Progress?
        public var unanswered: Int
        public var last: Last?
    }
    public struct Chat: Decodable, Sendable { public var threadId: String; public var title: String? }
    public var threads: [Summary]
    public var mainChat: String?
    public var chats: [Chat]?
}

/// The server's glance (`A0.threads.glance`): its open threads, and the questions and sends of those asking, by thread.
public struct ServerGlance: Decodable, Sendable {
    public var list: ServerThreadList
    public var reads: [String: ServerThreadRead]
}

/// The parts of a thread's timeline (`A0.threads.read`) that say which questions wait.
public struct ServerThreadRead: Decodable, Sendable {
    public struct Entry: Decodable, Sendable {
        public struct Question: Decodable, Sendable {
            public struct Option: Decodable, Sendable { public var label: String }
            public var id: String
            public var question: String
            public var header: String?
            public var options: [Option]
            public var multi: Bool
            public var recommended: Int?
        }
        public var id: String
        public var type: String
        public var questions: [Question]?
        public var ask: String?
        public var questionIds: [String]?
    }
    public var entries: [Entry]
}

extension Glance {
    /// The glance of a list and the timelines read for its threads with questions open (`reads`, by thread id).
    public static func build(list: ServerThreadList, reads: [String: ServerThreadRead], at: Date) -> Glance {
        let names = Dictionary((list.chats ?? []).map { ($0.threadId, $0.title) }, uniquingKeysWith: { first, _ in first })
        let open = list.threads.filter { $0.state == "open" }
        // What waits on the person first, then the newest activity.
        let ordered = open.sorted { a, b in
            if (a.unanswered > 0) != (b.unanswered > 0) { return a.unanswered > 0 }
            return a.updatedAt > b.updatedAt
        }
        let threads = ordered.prefix(threadsMax).map { summary in
            let chat = summary.owner ?? list.mainChat
            return GlanceThread(
                id: summary.id, chat: chat, chatTitle: chat.flatMap { names[$0] ?? nil },
                title: summary.title, kind: summary.kind, state: summary.state, waiting: summary.unanswered,
                done: summary.progress?.done, total: summary.progress?.total, updatedAt: summary.updatedAt,
                last: summary.last.map { String($0.text.prefix(200)) })
        }
        var questions: [GlanceQuestion] = []
        for summary in ordered where summary.unanswered > 0 {
            guard let read = reads[summary.id] else { continue }
            questions += unanswered(read).map { ask, question in
                GlanceQuestion(
                    thread: summary.id, threadTitle: summary.title, ask: ask, questionId: question.id,
                    question: question.question, header: question.header,
                    options: question.options.map(\.label), recommended: question.recommended, multi: question.multi)
            }
        }
        return Glance(
            at: at.timeIntervalSince1970 * 1000,
            waiting: open.reduce(0) { $0 + $1.unanswered },
            open: open.count,
            threads: Array(threads),
            questions: Array(questions.prefix(questionsMax)))
    }

    /// The questions of a timeline not sent yet, newest ask first, each ask's in its own order.
    static func unanswered(_ read: ServerThreadRead) -> [(String, ServerThreadRead.Entry.Question)] {
        var sent = Set<String>()
        for entry in read.entries where entry.type == "sent" {
            for id in entry.questionIds ?? [] { sent.insert("\(entry.ask ?? "")/\(id)") }
        }
        var waiting: [(String, ServerThreadRead.Entry.Question)] = []
        for entry in read.entries.reversed() where entry.type == "question" {
            for question in entry.questions ?? [] where !sent.contains("\(entry.id)/\(question.id)") {
                waiting.append((entry.id, question))
            }
        }
        return waiting
    }
}

// MARK: - A new thread from what was said

/// A thread from words said on the watch, as Workbench's message box makes one: the first line is the title (cut at a
/// word, with "…", past 80 characters), the text is the whole message when anything was cut or more lines follow.
public func threadFromMessage(_ message: String) -> (title: String, text: String)? {
    let whole = message.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !whole.isEmpty else { return nil }
    let first = (whole.split(separator: "\n", omittingEmptySubsequences: false).first.map(String.init) ?? "")
        .trimmingCharacters(in: .whitespaces)
    var title = first
    let max = 80
    if first.count > max {
        let room = String(first.prefix(max - 1))
        if let space = room.lastIndex(of: " "), room.distance(from: room.startIndex, to: space) > max / 2 {
            title = String(room[..<space]).trimmingCharacters(in: .whitespaces) + "…"
        } else {
            title = room.trimmingCharacters(in: .whitespaces) + "…"
        }
    }
    return (title, title == whole ? "" : whole)
}
