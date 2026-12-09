#if os(macOS)
import AppKit
import SwiftUI
import XCTest
@testable import GlanceKit

/// Every widget view at every size it is drawn at, over the stress set: written as PNGs to `$GLANCE_RENDERS` (the CI
/// uploads them, and someone looks at them), and each checked to draw something and to stay inside its size.
@MainActor
final class RenderTests: XCTestCase {
    /// The widget sizes on an iPhone 16 Pro class phone, in points.
    static let sizes: [(String, CGSize)] = [
        ("small", CGSize(width: 170, height: 170)),
        ("medium", CGSize(width: 364, height: 170)),
        ("large", CGSize(width: 364, height: 382)),
        ("circular", CGSize(width: 72, height: 72)),
        ("rectangular", CGSize(width: 172, height: 76)),
    ]

    static let now = Date(timeIntervalSince1970: 1_800_000_000)

    static func thread(_ index: Int, title: String, kind: String = "task", waiting: Int = 0, steps: (Int, Int)? = nil) -> GlanceThread {
        GlanceThread(id: "t\(index)", chat: "c", chatTitle: "omp-app", title: title, kind: kind, state: "open",
                     waiting: waiting, done: steps?.0, total: steps?.1, updatedAt: now.timeIntervalSince1970 * 1000,
                     last: "The latest words of the thread")
    }

    /// The stress set: none, one, many, long and odd titles, huge counts, stale, never read.
    static var fixtures: [(String, Glance)] {
        let fresh = now.timeIntervalSince1970 * 1000 - 120_000
        let kinds = ["bug", "feature", "task", "question"]
        let titles = [
            "Fix the release",
            String(repeating: "A very long thread title that goes on ", count: 6),
            "🚀 Ship the iPhone app 📱 with emoji ✅",
            "修复苹果手表应用的同步问题并测试",
            "تحديث التطبيق على الهاتف",
            "x",
        ]
        let many = (0..<40).map { index in
            thread(index, title: titles[index % titles.count], kind: kinds[index % 4], waiting: index % 3 == 0 ? 2 : 0,
                   steps: index % 2 == 0 ? (index % 50, 50) : nil)
        }
        let question = GlanceQuestion(
            thread: "t0", threadTitle: titles[1], ask: "e1", questionId: "q",
            question: "Retry the switch to omp 19.3.0 now, with no chat resumed by hand until it is done? " + titles[3],
            header: "Retry?", options: ["Retry now", "Tonight"], recommended: 0, multi: false)
        return [
            ("never-read", Glance.empty),
            ("none-open", Glance(at: fresh, waiting: 0, open: 0, threads: [], questions: [])),
            ("one", Glance(at: fresh, waiting: 0, open: 1, threads: [thread(0, title: "Fix the release", steps: (0, 1))], questions: [])),
            ("busy", Glance(at: fresh, waiting: 999, open: 40, threads: Array(many.prefix(Glance.threadsMax)), questions: [question])),
            ("huge-count", Glance(at: fresh, waiting: 12345, open: 1, threads: [thread(0, title: titles[2], waiting: 12345, steps: (49, 50))], questions: [question])),
            ("stale", Glance(at: fresh - 2 * 86_400_000, waiting: 1, open: 2, threads: Array(many.prefix(2)), questions: [question])),
            ("odd-titles", Glance(at: fresh, waiting: 3, open: 6, threads: (0..<6).map { thread($0, title: titles[$0], kind: kinds[$0 % 4], waiting: $0 % 2) }, questions: [])),
        ]
    }

    func view(_ name: String, _ glance: Glance) -> AnyView {
        switch name {
        case "small": return AnyView(GlanceSmallView(glance, now: Self.now))
        // Rows without their links: ImageRenderer draws a Link as a placeholder (the widget links them).
        case "medium": return AnyView(GlanceListView(glance, rows: 3, showQuestion: false, linked: false, now: Self.now))
        case "large": return AnyView(GlanceListView(glance, rows: 6, showQuestion: true, linked: false, now: Self.now))
        case "circular": return AnyView(GlanceCircularView(glance))
        default: return AnyView(GlanceRectangularView(glance))
        }
    }

    func testEveryWidgetViewDrawsInsideItsSizeForEveryFixture() throws {
        let folder = ProcessInfo.processInfo.environment["GLANCE_RENDERS"].map { URL(fileURLWithPath: $0) }
        if let folder { try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true) }
        for (fixture, glance) in Self.fixtures {
            for (name, size) in Self.sizes {
                let inner = CGSize(width: size.width - 28, height: size.height - 28)
                // What the view wants at the widget's size: more than the size means it would be cut.
                let wanted = NSHostingView(rootView: view(name, glance).frame(width: inner.width)).fittingSize
                if name != "circular" {
                    XCTAssertLessThanOrEqual(wanted.height, inner.height + 1, "\(fixture) \(name) wants \(wanted.height) of \(inner.height)")
                }
                let drawn = view(name, glance)
                    .frame(width: inner.width, height: inner.height, alignment: .topLeading)
                    .padding(14)
                    .background(Color(white: 0.12))
                    .environment(\.colorScheme, .dark)
                let renderer = ImageRenderer(content: drawn)
                renderer.scale = 2
                let image = try XCTUnwrap(renderer.cgImage, "\(fixture) \(name) drew nothing")
                XCTAssertEqual(image.width, Int(size.width * 2))
                if let folder {
                    let rep = NSBitmapImageRep(cgImage: image)
                    try rep.representation(using: .png, properties: [:])?
                        .write(to: folder.appendingPathComponent("\(fixture)-\(name).png"))
                }
            }
        }
    }
}
#endif
