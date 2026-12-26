import XCTest
@testable import GlanceKit

final class GlanceTests: XCTestCase {
    private func list(_ json: String) throws -> ServerThreadList {
        try JSONDecoder().decode(ServerThreadList.self, from: Data(json.utf8))
    }

    private func read(_ json: String) throws -> ServerThreadRead {
        try JSONDecoder().decode(ServerThreadRead.self, from: Data(json.utf8))
    }

    /// A summary as the server sends it, with fields the glance does not read (they must not stop decoding).
    private func summary(_ id: String, state: String = "open", updatedAt: Double, unanswered: Int = 0,
                         owner: String? = "c1", progress: String = "null") -> String {
        """
        {"id":"\(id)","title":"Thread \(id)","kind":"task","state":"\(state)","owner":\(owner.map { "\"\($0)\"" } ?? "null"),
        "createdAt":1,"createdBy":{"kind":"person"},"updatedAt":\(updatedAt),"progress":\(progress),
        "unanswered":\(unanswered),"links":[],"last":{"type":"update","text":"latest words","at":1},"entries":3}
        """
    }

    func testOpenThreadsWaitingFirstThenNewestClosedLeftOutChatNamed() throws {
        let threads = [
            summary("old", updatedAt: 100),
            summary("closed", state: "closed", updatedAt: 900),
            summary("asks", updatedAt: 50, unanswered: 2),
            summary("new", updatedAt: 500, owner: nil, progress: #"{"done":3,"total":5}"#),
        ].joined(separator: ",")
        let built = Glance.build(
            list: try list(#"{"threads":[\#(threads)],"mainChat":"main","chats":[{"threadId":"c1","title":"omp-app"},{"threadId":"main","title":null}],"briefing":null}"#),
            reads: [:], at: Date(timeIntervalSince1970: 1000))
        XCTAssertEqual(built.threads.map(\.id), ["asks", "new", "old"])
        XCTAssertEqual(built.waiting, 2)
        XCTAssertEqual(built.open, 3)
        XCTAssertEqual(built.at, 1_000_000)
        XCTAssertEqual(built.threads[0].chatTitle, "omp-app")
        // A thread no chat owns goes to the main chat, whose name is not known yet.
        XCTAssertEqual(built.threads[1].chat, "main")
        XCTAssertNil(built.threads[1].chatTitle)
        XCTAssertEqual(built.threads[1].steps, "3/5")
        XCTAssertNil(built.threads[2].steps)
    }

    func testKeepsAtMostTheCapsOfThreadsAndQuestions() throws {
        let many = (0..<40).map { summary("t\($0)", updatedAt: Double($0), unanswered: 1) }.joined(separator: ",")
        let asking = #"{"entries":[{"id":"e1","type":"question","questions":[{"id":"q","question":"Which?","options":[{"label":"A"}],"multi":false}]}]}"#
        var reads: [String: ServerThreadRead] = [:]
        for index in 0..<40 { reads["t\(index)"] = try read(asking) }
        let built = Glance.build(list: try list(#"{"threads":[\#(many)],"mainChat":null}"#), reads: reads, at: Date())
        XCTAssertEqual(built.threads.count, Glance.threadsMax)
        XCTAssertEqual(built.questions.count, Glance.questionsMax)
        XCTAssertEqual(built.waiting, 40)
        XCTAssertEqual(built.threads.first?.id, "t39")
    }

    func testAQuestionSentIsNoLongerWaitingAnotherOfTheSameAskStill() throws {
        let timeline = #"""
        {"entries":[
          {"id":"e1","type":"question","questions":[
            {"id":"colour","question":"Which colour?","header":"Colour","options":[{"label":"Red"},{"label":"Blue","description":"calm"}],"multi":false,"recommended":1},
            {"id":"size","question":"Which size?","options":[],"multi":false}]},
          {"id":"e2","type":"answer","ask":"e1","questionId":"colour","answer":{"picked":["Blue"],"skipped":false}},
          {"id":"e3","type":"sent","ask":"e1","questionIds":["colour"]},
          {"id":"e4","type":"question","questions":[{"id":"colour","question":"Again?","options":[{"label":"Yes"}],"multi":true}]}
        ]}
        """#
        let waiting = Glance.unanswered(try read(timeline))
        XCTAssertEqual(waiting.map { "\($0.0)/\($0.1.id)" }, ["e4/colour", "e1/size"])
        let built = Glance.build(
            list: try list(#"{"threads":[\#(summary("t", updatedAt: 1, unanswered: 2))],"mainChat":null}"#),
            reads: ["t": try read(timeline)], at: Date())
        XCTAssertEqual(built.questions.map(\.question), ["Again?", "Which size?"])
        XCTAssertEqual(built.questions[0].multi, true)
        XCTAssertEqual(built.questions[1].options, [])
    }

    func testAgeAndStale() {
        let now = Date(timeIntervalSince1970: 100_000)
        func glance(secondsAgo: Double) -> Glance {
            Glance(at: (100_000 - secondsAgo) * 1000, waiting: 0, open: 0, threads: [], questions: [])
        }
        XCTAssertEqual(Glance.empty.age(now: now), "never read")
        XCTAssertEqual(glance(secondsAgo: 30).age(now: now), "now")
        XCTAssertEqual(glance(secondsAgo: 300).age(now: now), "5 min ago")
        XCTAssertEqual(glance(secondsAgo: 7200).age(now: now), "2 h ago")
        XCTAssertEqual(glance(secondsAgo: 86_400).age(now: now), "1 day ago")
        XCTAssertFalse(glance(secondsAgo: 3600).isStale(now: now))
        XCTAssertTrue(glance(secondsAgo: 7 * 3600).isStale(now: now))
        XCTAssertFalse(Glance.empty.isStale(now: now))
    }

    func testThreadFromMessageAsWorkbenchMessageBox() {
        XCTAssertNil(threadFromMessage("   \n "))
        XCTAssertEqual(threadFromMessage("  Is the build green? ")?.title, "Is the build green?")
        XCTAssertEqual(threadFromMessage("Is the build green?")?.text, "")
        let two = threadFromMessage("First line\nsecond line")
        XCTAssertEqual(two?.title, "First line")
        XCTAssertEqual(two?.text, "First line\nsecond line")
        let long = String(repeating: "word ", count: 30)
        let cut = threadFromMessage(long)
        XCTAssertTrue(cut?.title.hasSuffix("…") ?? false)
        XCTAssertLessThanOrEqual(cut?.title.count ?? 99, 80)
        XCTAssertEqual(cut?.text, long.trimmingCharacters(in: .whitespaces))
        let noSpace = threadFromMessage(String(repeating: "x", count: 100))
        XCTAssertEqual(noSpace?.title.count, 80)
    }

    func testThreadLinkOpensItsChat() {
        let thread = GlanceThread(id: "mx1", chat: "01a1", chatTitle: nil, title: "T", kind: "bug", state: "open",
                                  waiting: 0, done: nil, total: nil, updatedAt: 0, last: nil)
        XCTAssertEqual(thread.link.absoluteString, "ompapp-native://thread/mx1?chat=01a1")
    }

    func testRequestsAndRepliesRoundTripAsTheWatchSendsThem() throws {
        let requests: [WatchRequest] = [
            .refresh,
            .answer(thread: "t", ask: "e1", questionId: "q", picked: ["Blue"], typed: nil),
            .answer(thread: "t", ask: "e1", questionId: "q", picked: [], typed: "a dictated answer — with ü and 漢字"),
            .message(thread: "t", text: "hello"),
            .ask(text: "What is left?"),
            .setState(thread: "t", open: false),
        ]
        for request in requests {
            let data = try JSONEncoder().encode(request)
            XCTAssertEqual(try JSONDecoder().decode(WatchRequest.self, from: data), request)
        }
        let reply = WatchReply(ok: false, problem: "Could not reach your server")
        XCTAssertEqual(try JSONDecoder().decode(WatchReply.self, from: try JSONEncoder().encode(reply)), reply)
    }
}

/// A server stand-in that records the calls and answers with what a test gives.
final class RecordedServer: ServerCalls, @unchecked Sendable {
    var calls: [(String, [String: Any])] = []
    var answers: [String: String]
    var failOn: String?
    init(answers: [String: String], failOn: String? = nil) {
        self.answers = answers
        self.failOn = failOn
    }
    func call(_ port: String, _ method: String, _ args: [String: Any]) async throws -> Data {
        calls.append((method, args))
        if method == failOn { throw ServerProblem("The server refused it.") }
        return Data((answers[method] ?? "{}").utf8)
    }
}

final class RelayTests: XCTestCase {
    let emptyList = #"{"threads":[],"mainChat":null}"#

    func testAnAnswerIsGivenThenTheGlanceRead() async {
        let server = RecordedServer(answers: ["list": emptyList])
        let reply = await Relay.handle(.answer(thread: "t", ask: "e1", questionId: "q", picked: ["Blue"], typed: " "), on: server)
        XCTAssertTrue(reply.ok)
        // No `sendAnswers`: the server sends a whole ask by itself, and refuses a send with nothing left to send.
        // An older server has no `glance`: the list then.
        XCTAssertEqual(server.calls.map(\.0), ["answer", "glance", "list"])
        let answer = server.calls[0].1["answer"] as? [String: Any]
        XCTAssertEqual(answer?["picked"] as? [String], ["Blue"])
        XCTAssertNil(answer?["typed"], "blank words are no answer")
        XCTAssertEqual(server.calls[0].1["ask"] as? String, "e1")
        // The glance's list leaves out the closed threads not recently active, as the web app's start list does.
        XCTAssertEqual(server.calls[1].1["closed"] as? String, "recent")
    }

    func testNothingToSendIsRefusedBeforeTheServer() async {
        let server = RecordedServer(answers: ["list": emptyList])
        for request: WatchRequest in [
            .answer(thread: "t", ask: "e1", questionId: "q", picked: [], typed: "  "),
            .message(thread: "t", text: "\n"),
            .ask(text: ""),
        ] {
            let reply = await Relay.handle(request, on: server)
            XCTAssertFalse(reply.ok)
            XCTAssertNotNil(reply.problem)
        }
        XCTAssertTrue(server.calls.isEmpty)
    }

    func testANewQuestionGoesToTheMainChatTitledAsTheMessageBoxWould() async {
        let server = RecordedServer(answers: ["list": emptyList])
        _ = await Relay.handle(.ask(text: "Is the release out?\nAnd the .ipa?"), on: server)
        let open = server.calls.first { $0.0 == "open" }?.1
        XCTAssertEqual(open?["title"] as? String, "Is the release out?")
        XCTAssertEqual(open?["text"] as? String, "Is the release out?\nAnd the .ipa?")
        // Unsorted, as the page's message box opens one: the chat that takes it gives it its kind.
        XCTAssertEqual(open?["kind"] as? String, "new")
        XCTAssertEqual((open?["to"] as? [String: String])?["kind"], "main")
    }

    func testAServerRefusalSaysWhyAndReadsNothingMore() async {
        let server = RecordedServer(answers: ["list": emptyList], failOn: "setState")
        let reply = await Relay.handle(.setState(thread: "t", open: false), on: server)
        XCTAssertFalse(reply.ok)
        XCTAssertEqual(reply.problem, "The server refused it.")
        XCTAssertEqual(server.calls.map(\.0), ["setState"])
    }

    func testAServerWithItsOwnGlanceIsAskedOnce() async throws {
        let thread = #"{"id":"t1","title":"T","kind":"task","state":"open","owner":null,"updatedAt":1,"progress":null,"unanswered":1,"last":null}"#
        let question = #"{"id":"e2","type":"question","questions":[{"id":"q","question":"Go?","options":[],"multi":false}]}"#
        let answer = #"{"list":{"threads":[\#(thread)],"mainChat":null},"reads":{"t1":{"entries":[\#(question)]}}}"#
        let server = RecordedServer(answers: ["glance": answer])
        let glance = try await Relay.glance(from: server, at: Date())
        XCTAssertEqual(server.calls.map(\.0), ["glance"])
        XCTAssertEqual(glance.questions.map(\.question), ["Go?"])
        XCTAssertEqual(glance.waiting, 1)
    }

    func testTheGlanceReadsOnlyTheTimelinesWithQuestionsOpenAtMostEight() async throws {
        let threads = (0..<12).map { index in
            #"{"id":"t\#(index)","title":"T","kind":"task","state":"open","owner":null,"updatedAt":\#(index),"progress":null,"unanswered":\#(index % 2),"last":null}"#
        }.joined(separator: ",")
        let server = RecordedServer(answers: ["list": #"{"threads":[\#(threads)],"mainChat":null}"#, "read": #"{"entries":[]}"#])
        _ = try await Relay.glance(from: server, at: Date())
        let reads = server.calls.filter { $0.0 == "read" }.compactMap { $0.1["id"] as? String }
        XCTAssertEqual(reads, ["t11", "t9", "t7", "t5", "t3", "t1"])
    }
}

final class PairedServerTests: XCTestCase {
    /// The React Native app's saved server, as `src/saved.ts` writes it.
    func testTheNativeAppsSavedServerGivesItsAddressAndKey() throws {
        let saved = Data(#"{"origin":"https://server.example/","deviceId":"d1","key":"k1"}"#.utf8)
        let found = try XCTUnwrap(PairedServer.parseSaved(saved))
        XCTAssertEqual(found.origin.absoluteString, "https://server.example")
        XCTAssertEqual(found.key, "k1")
        XCTAssertNil(PairedServer.parseSaved(Data(#"{"origin":"ftp://x","key":"k"}"#.utf8)))
        XCTAssertNil(PairedServer.parseSaved(Data(#"{"origin":"https://x","key":""}"#.utf8)))
        XCTAssertNil(PairedServer.parseSaved(Data("not json".utf8)))
    }

    /// The server lets a paired device in from afar only from its own origin: a widget or watch that sent another (the
    /// Capacitor app's `capacitor://localhost`) was turned away from Dec 9 on ("origin not allowed").
    func testTheConnectionSendsTheServersOwnOrigin() {
        XCTAssertEqual(ServerConnection.originHeader(for: URL(string: "https://server.example.ts.net/")!), "https://server.example.ts.net")
        XCTAssertEqual(ServerConnection.originHeader(for: URL(string: "https://test.example.ts.net:4451")!), "https://test.example.ts.net:4451")
        XCTAssertEqual(ServerConnection.originHeader(for: URL(string: "http://127.0.0.1:4317/app")!), "http://127.0.0.1:4317")
    }
}
