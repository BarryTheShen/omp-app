import Foundation

extension Glance {
    /// What the widget gallery shows, and the watch's screenshots in the simulator check (`-omp-demo`).
    public static var demo: Glance {
        let now = Date().timeIntervalSince1970 * 1000
        let threads = [
            GlanceThread(id: "d1", chat: "c1", chatTitle: "omp-app", title: "Install the iPhone app", kind: "feature",
                         state: "open", waiting: 1, done: 4, total: 6, updatedAt: now - 60_000,
                         last: "Your server is ready: install omp-app_0.3.1757.ipa when you can."),
            GlanceThread(id: "d2", chat: "c1", chatTitle: "omp-app", title: "Release 0.3.1758", kind: "task",
                         state: "open", waiting: 0, done: 2, total: 3, updatedAt: now - 300_000, last: "Building on GitHub."),
            GlanceThread(id: "d3", chat: "c2", chatTitle: "Internships", title: "Vertiv application", kind: "task",
                         state: "open", waiting: 0, done: nil, total: nil, updatedAt: now - 3_600_000, last: nil),
        ]
        let question = GlanceQuestion(
            thread: "d1", threadTitle: "Install the iPhone app", ask: "e1", questionId: "q",
            question: "Install Lantern Bay on your iPhone now?", header: "Install",
            options: ["Installed, works", "Something is wrong", "Later"], recommended: 0, multi: false)
        return Glance(at: now - 60_000, waiting: 1, open: 3, threads: threads, questions: [question])
    }
}
