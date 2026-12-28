import SwiftUI

/// A thread's kind as a colour, as Workbench marks it.
public func kindColor(_ kind: String) -> Color {
    switch kind {
    case "bug": return .red
    case "feature": return .purple
    case "question": return .green
    default: return .blue
    }
}

/// "3 waiting on you", "Nothing waits on you".
public func waitingText(_ count: Int) -> String {
    count == 0 ? "Nothing waits on you" : count == 1 ? "1 question waits on you" : "\(count) questions wait on you"
}

/// One open thread in a row: its kind's mark, its title, and what waits or how far it is.
public struct GlanceThreadRow: View {
    let thread: GlanceThread
    public init(_ thread: GlanceThread) { self.thread = thread }
    public var body: some View {
        HStack(spacing: 6) {
            Circle().fill(kindColor(thread.kind)).frame(width: 6, height: 6)
            Text(thread.title).font(.caption).lineLimit(1).truncationMode(.tail)
            Spacer(minLength: 2)
            if thread.waiting > 0 {
                Text("\(thread.waiting)?")
                    .font(.caption2.weight(.semibold)).foregroundStyle(.orange)
                    .accessibilityLabel("\(thread.waiting) waiting")
            } else if let steps = thread.steps {
                Text(steps).font(.caption2).foregroundStyle(.secondary).monospacedDigit()
            }
        }
    }
}

/// The age line: when the server was read, orange once it is old.
struct AgeLine: View {
    let glance: Glance
    let now: Date
    var body: some View {
        Text(glance.at == 0 ? "Open Lantern Bay once" : "as of \(glance.age(now: now))")
            .font(.caption2)
            .foregroundStyle(glance.isStale(now: now) ? .orange : .secondary)
            .lineLimit(1)
    }
}

/// The small widget: the count that waits, the newest thread, and the age.
public struct GlanceSmallView: View {
    let glance: Glance
    let now: Date
    public init(_ glance: Glance, now: Date = Date()) {
        self.glance = glance
        self.now = now
    }
    public var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline) {
                Text(glance.at == 0 ? "–" : glance.waiting > 999 ? "999+" : "\(glance.waiting)")
                    .font(.system(size: 34, weight: .semibold, design: .rounded))
                    .foregroundStyle(glance.waiting > 0 ? .orange : .primary)
                    .minimumScaleFactor(0.5).lineLimit(1)
                Spacer(minLength: 0)
                Text("Lantern").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
            }
            Text(glance.waiting == 1 ? "waits on you" : "wait on you").font(.caption).foregroundStyle(.secondary)
            Spacer(minLength: 0)
            if let first = glance.threads.first {
                Text(first.title).font(.caption.weight(.medium)).lineLimit(2)
            } else if glance.at != 0 {
                Text("No open threads").font(.caption).foregroundStyle(.secondary)
            }
            AgeLine(glance: glance, now: now)
        }
    }
}

/// The medium and large widgets: the count, then the open threads (3 or 6) and, in the large one, the first question.
/// `linked`: each row opens its thread (the widget); off where links cannot be drawn (the render tests).
public struct GlanceListView: View {
    let glance: Glance
    let now: Date
    let rows: Int
    let showQuestion: Bool
    let linked: Bool
    public init(_ glance: Glance, rows: Int, showQuestion: Bool, linked: Bool = true, now: Date = Date()) {
        self.glance = glance
        self.rows = rows
        self.showQuestion = showQuestion
        self.linked = linked
        self.now = now
    }
    public var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack {
                Text(glance.at == 0 ? "Lantern" : waitingText(glance.waiting))
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(glance.waiting > 0 ? .orange : .primary)
                    .lineLimit(1)
                Spacer(minLength: 4)
                if glance.at != 0 { Text("\(glance.open) open").font(.caption2).foregroundStyle(.secondary) }
            }
            if showQuestion, let question = glance.questions.first {
                VStack(alignment: .leading, spacing: 2) {
                    Text(question.threadTitle).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                    Text(question.question).font(.caption).lineLimit(3)
                }
                .padding(6)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 8).fill(Color.orange.opacity(0.15)))
            }
            if glance.threads.isEmpty, glance.at != 0 {
                Text("No open threads").font(.caption).foregroundStyle(.secondary)
            }
            ForEach(glance.threads.prefix(rows)) { thread in
                if linked {
                    Link(destination: thread.link) { GlanceThreadRow(thread) }
                } else {
                    GlanceThreadRow(thread)
                }
            }
            Spacer(minLength: 0)
            HStack {
                AgeLine(glance: glance, now: now)
                Spacer(minLength: 0)
                // Every open thread counts, also those the glance did not keep.
                let more = max(glance.open, glance.threads.count) - min(rows, glance.threads.count)
                if more > 0 {
                    Text("+\(more) more").font(.caption2).foregroundStyle(.secondary)
                }
            }
        }
    }
}

/// Lock Screen, round: the count with a mark ("–" before the app first read the server).
public struct GlanceCircularView: View {
    let glance: Glance
    public init(_ glance: Glance) { self.glance = glance }
    public var body: some View {
        VStack(spacing: 0) {
            Image(systemName: glance.waiting > 0 ? "questionmark.bubble.fill" : "checkmark.bubble")
                .font(.system(size: 14))
            Text(glance.at == 0 ? "–" : glance.waiting > 99 ? "99+" : "\(glance.waiting)")
                .font(.system(size: 16, weight: .semibold, design: .rounded))
                .minimumScaleFactor(0.6)
        }
        .accessibilityLabel(glance.at == 0 ? "Open Lantern Bay once" : waitingText(glance.waiting))
    }
}

/// Lock Screen, a line: the count and the newest thread.
public struct GlanceRectangularView: View {
    let glance: Glance
    public init(_ glance: Glance) { self.glance = glance }
    public var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(glance.at == 0 ? "Lantern" : glance.waiting == 0 ? "Lantern: nothing waits" : "Lantern: \(glance.waiting) waiting")
                .font(.headline).lineLimit(1)
            Text(glance.at == 0 ? "Open Lantern Bay once"
                 : glance.questions.first?.question ?? glance.threads.first?.title ?? "No open threads")
                .font(.caption).lineLimit(2)
        }
    }
}
