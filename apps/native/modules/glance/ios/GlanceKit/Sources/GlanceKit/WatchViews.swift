import SwiftUI

/// What the watch can do, carried out through the iPhone (`WatchRequest`); each says when it is done.
public struct WatchActions {
    public var refresh: () -> Void
    public var answer: (GlanceQuestion, [String], String?) -> Void
    public var message: (GlanceThread, String) -> Void
    public var ask: (String) -> Void
    public var setState: (GlanceThread, Bool) -> Void
    public init(refresh: @escaping () -> Void, answer: @escaping (GlanceQuestion, [String], String?) -> Void,
                message: @escaping (GlanceThread, String) -> Void, ask: @escaping (String) -> Void,
                setState: @escaping (GlanceThread, Bool) -> Void) {
        self.refresh = refresh
        self.answer = answer
        self.message = message
        self.ask = ask
        self.setState = setState
    }
    public static let none = WatchActions(refresh: {}, answer: { _, _, _ in }, message: { _, _ in }, ask: { _ in },
                                          setState: { _, _ in })
}

/// Where the watch is with a request: idle, sending, or why the last one failed.
public enum WatchStatus: Equatable {
    case idle
    case sending
    case done(String)
    case failed(String)
}

/// The watch's first screen: what waits (questions to answer), a new question for the main chat, the open threads.
public struct WatchHomeView: View {
    let glance: Glance
    let status: WatchStatus
    let phoneReachable: Bool
    let actions: WatchActions
    let now: Date
    @State private var newAsk = ""

    public init(glance: Glance, status: WatchStatus, phoneReachable: Bool, actions: WatchActions, now: Date = Date()) {
        self.glance = glance
        self.status = status
        self.phoneReachable = phoneReachable
        self.actions = actions
        self.now = now
    }

    public var body: some View {
        NavigationStack {
            List {
                Section {
                    WatchStatusLine(glance: glance, status: status, phoneReachable: phoneReachable, now: now)
                }
                if !glance.questions.isEmpty {
                    Section(glance.questions.count == 1 ? "Waiting on you" : "\(glance.questions.count) waiting on you") {
                        ForEach(glance.questions) { question in
                            NavigationLink {
                                WatchQuestionView(question: question, status: status, actions: actions)
                            } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(question.question).font(.footnote).lineLimit(3)
                                    Text(question.threadTitle).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                                }
                            }
                        }
                    }
                }
                Section("Ask the main chat") {
                    TextField("Ask something", text: $newAsk)
                        .onSubmit {
                            let words = newAsk
                            newAsk = ""
                            actions.ask(words)
                        }
                }
                Section(glance.open == 0 ? "No open threads" : "\(glance.open) open") {
                    ForEach(glance.threads) { thread in
                        NavigationLink {
                            WatchThreadView(thread: thread, status: status, actions: actions)
                        } label: {
                            GlanceThreadRow(thread)
                        }
                    }
                }
                Section {
                    Button("Refresh", action: actions.refresh)
                }
            }
            .navigationTitle("Lantern")
        }
    }
}

/// When it was read, whether the iPhone answers, and how the last request went.
struct WatchStatusLine: View {
    let glance: Glance
    let status: WatchStatus
    let phoneReachable: Bool
    let now: Date
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(waitingText(glance.waiting)).font(.footnote.weight(.semibold))
                .foregroundStyle(glance.waiting > 0 ? .orange : .primary)
            switch status {
            case .sending: Text("Sending through your iPhone…").font(.caption2)
            case .done(let what): Text(what).font(.caption2).foregroundStyle(.green)
            case .failed(let why): Text(why).font(.caption2).foregroundStyle(.red)
            case .idle:
                Text(glance.at == 0 ? "Waiting for your iPhone" : "as of \(glance.age(now: now))")
                    .font(.caption2).foregroundStyle(glance.isStale(now: now) ? .orange : .secondary)
            }
            if !phoneReachable {
                Text("iPhone not reachable: open Lantern Bay on it").font(.caption2).foregroundStyle(.orange)
            }
        }
    }
}

/// One question: its options as buttons (several picked for a multi-choice), or words said.
public struct WatchQuestionView: View {
    let question: GlanceQuestion
    let status: WatchStatus
    let actions: WatchActions
    @State private var picked: Set<String> = []
    @State private var typed = ""
    @Environment(\.dismiss) private var dismiss

    public init(question: GlanceQuestion, status: WatchStatus, actions: WatchActions) {
        self.question = question
        self.status = status
        self.actions = actions
    }

    public var body: some View {
        List {
            Section {
                if let header = question.header { Text(header).font(.caption2).foregroundStyle(.secondary) }
                Text(question.question).font(.footnote)
                Text(question.threadTitle).font(.caption2).foregroundStyle(.secondary)
            }
            if !question.options.isEmpty {
                Section(question.multi ? "Pick any" : "Pick one") {
                    ForEach(Array(question.options.enumerated()), id: \.offset) { index, label in
                        Button {
                            if question.multi {
                                if picked.contains(label) { picked.remove(label) } else { picked.insert(label) }
                            } else {
                                actions.answer(question, [label], nil)
                                dismiss()
                            }
                        } label: {
                            HStack {
                                Text(label).font(.footnote).lineLimit(3)
                                Spacer(minLength: 2)
                                if picked.contains(label) { Image(systemName: "checkmark") }
                                else if question.recommended == index { Text("pick").font(.caption2).foregroundStyle(.green) }
                            }
                        }
                    }
                    if question.multi {
                        Button("Send \(picked.count) picked") {
                            actions.answer(question, question.options.filter(picked.contains), nil)
                            dismiss()
                        }
                        .disabled(picked.isEmpty)
                    }
                }
            }
            Section(question.options.isEmpty ? "Your answer" : "Or say it") {
                TextField("Answer", text: $typed)
                    .onSubmit {
                        let words = typed
                        typed = ""
                        actions.answer(question, question.multi ? question.options.filter(picked.contains) : [], words)
                        dismiss()
                    }
            }
        }
        .navigationTitle("Question")
    }
}

/// One thread: its latest entry, progress, a reply, and close or open again.
public struct WatchThreadView: View {
    let thread: GlanceThread
    let status: WatchStatus
    let actions: WatchActions
    @State private var reply = ""

    public init(thread: GlanceThread, status: WatchStatus, actions: WatchActions) {
        self.thread = thread
        self.status = status
        self.actions = actions
    }

    public var body: some View {
        List {
            Section {
                Text(thread.title).font(.footnote.weight(.semibold))
                HStack(spacing: 4) {
                    Circle().fill(kindColor(thread.kind)).frame(width: 6, height: 6)
                    Text(thread.kind).font(.caption2)
                    if let steps = thread.steps { Text("· \(steps)").font(.caption2).monospacedDigit() }
                    if thread.waiting > 0 { Text("· \(thread.waiting) waiting").font(.caption2).foregroundStyle(.orange) }
                }
                if let chat = thread.chatTitle { Text(chat).font(.caption2).foregroundStyle(.secondary).lineLimit(1) }
                if let last = thread.last { Text(last).font(.caption2).lineLimit(6) }
            }
            Section("Write in it") {
                TextField("Message", text: $reply)
                    .onSubmit {
                        let words = reply
                        reply = ""
                        actions.message(thread, words)
                    }
            }
            Section {
                if thread.state == "open" {
                    Button("Close thread", role: .destructive) { actions.setState(thread, false) }
                } else {
                    Button("Reopen") { actions.setState(thread, true) }
                }
            }
        }
        .navigationTitle(thread.kind.capitalized)
    }
}
