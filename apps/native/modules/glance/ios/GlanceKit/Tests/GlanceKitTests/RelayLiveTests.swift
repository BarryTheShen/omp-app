import XCTest
@testable import GlanceKit

/// The watch's requests carried out by the real connection against a throwaway server of this checkout with omp's fake
/// model (`apps/ios/scripts/sim-check.ts` starts it and passes `OMP_TEST_SERVER`, a device key paired as the iPhone app
/// in `OMP_TEST_KEY`, and the server's workspace in `OMP_TEST_FOLDER`). Skipped without them.
final class RelayLiveTests: XCTestCase {
    var origin: URL!
    var key = ""
    var folder = ""

    override func setUpWithError() throws {
        let env = ProcessInfo.processInfo.environment
        guard let server = env["OMP_TEST_SERVER"], let key = env["OMP_TEST_KEY"], let folder = env["OMP_TEST_FOLDER"] else {
            throw XCTSkip("no test server (OMP_TEST_SERVER, OMP_TEST_KEY, OMP_TEST_FOLDER)")
        }
        origin = URL(string: server)
        self.key = key
        self.folder = folder
    }

    private func connection() async throws -> ServerConnection {
        try await ServerConnection.open(origin: origin, key: key)
    }

    /// Asks again until `done` holds for the glance, up to `seconds` (a chat answers through its omp).
    private func until(_ seconds: Double, _ what: String, _ done: (Glance) -> Bool) async throws -> Glance {
        let deadline = Date().addingTimeInterval(seconds)
        var last = Glance.empty
        while Date() < deadline {
            let server = try await connection()
            defer { server.close() }
            last = try await Relay.glance(from: server, at: Date())
            if done(last) { return last }
            try await Task.sleep(nanoseconds: 1_000_000_000)
        }
        XCTFail("waited \(Int(seconds)) s for \(what); last glance: \(last.threads.map(\.title)), \(last.questions.map(\.question))")
        return last
    }

    func testAKeyTheServerDoesNotKnowIsRefusedAsUnpaired() async {
        do {
            _ = try await ServerConnection.open(origin: origin, key: String(repeating: "A", count: 43))
            XCTFail("a key the server does not know opened a connection")
        } catch let problem as ServerProblem {
            XCTAssertTrue(problem.unpaired, problem.description)
        } catch {
            XCTFail("\(error)")
        }
    }

    func testEverythingTheWatchDoes() async throws {
        let stamp = Int(Date().timeIntervalSince1970)
        let title = "Watch relay test \(stamp)"
        // A thread in a new chat of its own, opened as the person would: that chat answers in it.
        do {
            let server = try await connection()
            defer { server.close() }
            _ = try await server.request("A0.threads", "open", [
                "title": title, "kind": "task", "text": "", "to": ["kind": "new", "folder": folder],
            ])
        }
        var glance = try await until(30, "the new thread") { $0.threads.contains { $0.title == title } }
        let thread = try XCTUnwrap(glance.threads.first { $0.title == title })
        let chat = try XCTUnwrap(thread.chat)

        // Its chat asks a question there (omp's fake model calls thread_ask when told to); the watch answers it.
        let asking = #"call_tool thread_ask {"id":"\#(thread.id)","questions":[{"id":"colour","question":"Which colour, \#(stamp)?","options":[{"label":"Red"},{"label":"Blue"}],"recommended":1}]}"#
        let sent = await Relay.handle(.message(thread: thread.id, text: asking), on: try await connection())
        XCTAssertTrue(sent.ok, sent.problem ?? "")
        glance = try await until(90, "the chat's question") { $0.questions.contains { $0.thread == thread.id } }
        let question = try XCTUnwrap(glance.questions.first { $0.thread == thread.id })
        XCTAssertEqual(question.options, ["Red", "Blue"])
        XCTAssertEqual(question.recommended, 1)
        let answered = await Relay.handle(
            .answer(thread: thread.id, ask: question.ask, questionId: question.questionId, picked: ["Blue"], typed: nil),
            on: try await connection())
        XCTAssertTrue(answered.ok, answered.problem ?? "")
        XCTAssertFalse(answered.glance?.questions.contains { $0.thread == thread.id } ?? true, "the answered question still waits")

        // Close and reopen from the watch.
        let closed = await Relay.handle(.setState(thread: thread.id, open: false), on: try await connection())
        XCTAssertTrue(closed.ok, closed.problem ?? "")
        XCTAssertFalse(closed.glance?.threads.contains { $0.id == thread.id } ?? true, "a closed thread is still listed as open")
        let reopened = await Relay.handle(.setState(thread: thread.id, open: true), on: try await connection())
        XCTAssertTrue(reopened.glance?.threads.contains { $0.id == thread.id } ?? false, "the reopened thread is not listed")

        // Something new for the main chat: that chat becomes the main chat first.
        do {
            let server = try await connection()
            defer { server.close() }
            _ = try await server.request("A0.threads", "setMainChat", ["threadId": chat])
        }
        let ask = "From the watch \(stamp): what is left?"
        let asked = await Relay.handle(.ask(text: ask), on: try await connection())
        XCTAssertTrue(asked.ok, asked.problem ?? "")
        let new = try XCTUnwrap(asked.glance?.threads.first { $0.title == ask }, "the new question thread is not listed")
        // Unsorted, as the page's message box opens one: the main chat gives it its kind.
        XCTAssertEqual(new.kind, "new")
        XCTAssertEqual(new.chat, chat)

        // A burst: twenty messages from the watch, one after the other, each acknowledged.
        for index in 1...20 {
            let reply = await Relay.handle(.message(thread: thread.id, text: "Burst \(index) from the watch"), on: try await connection())
            XCTAssertTrue(reply.ok, "burst \(index): \(reply.problem ?? "")")
        }
        // A thread that does not exist is refused with words, not a crash.
        let missing = await Relay.handle(.message(thread: "nosuchthread0", text: "hello"), on: try await connection())
        XCTAssertFalse(missing.ok)
        XCTAssertNotNil(missing.problem)
    }
}
