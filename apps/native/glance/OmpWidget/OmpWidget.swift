import SwiftUI
import WidgetKit

/// The iPhone widget (#112 glance): what waits on the person, from the glance the app keeps in their shared App Group
/// (`GlanceRelay.swift` writes it whenever it reads the server; the app asks WidgetKit to redraw then). iOS redraws it
/// about every 15–60 minutes on its own and whenever the app reloads it while open. A tap opens the thread.
struct GlanceEntry: TimelineEntry {
    let date: Date
    let glance: Glance
}

struct GlanceProvider: TimelineProvider {
    func placeholder(in context: Context) -> GlanceEntry {
        GlanceEntry(date: Date(), glance: .demo)
    }

    func getSnapshot(in context: Context, completion: @escaping (GlanceEntry) -> Void) {
        completion(GlanceEntry(date: Date(), glance: context.isPreview ? .demo : GlanceStore.load() ?? .empty))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<GlanceEntry>) -> Void) {
        let now = Date()
        let entry = GlanceEntry(date: now, glance: GlanceStore.load() ?? .empty)
        // Drawn again in 15 minutes (its age line moves on), sooner whenever the app reloads it.
        completion(Timeline(entries: [entry], policy: .after(now.addingTimeInterval(15 * 60))))
    }
}

struct GlanceWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: GlanceEntry

    var body: some View {
        content
            .containerBackground(for: .widget) { Color(.systemBackground) }
            .widgetURL(entry.glance.threads.first?.link ?? URL(string: "ompapp-native://open"))
    }

    @ViewBuilder private var content: some View {
        switch family {
        case .systemSmall: GlanceSmallView(entry.glance, now: entry.date)
        case .systemMedium: GlanceListView(entry.glance, rows: 3, showQuestion: false, now: entry.date)
        case .accessoryCircular: GlanceCircularView(entry.glance)
        case .accessoryRectangular: GlanceRectangularView(entry.glance)
        default: GlanceListView(entry.glance, rows: 6, showQuestion: true, now: entry.date)
        }
    }
}

struct OmpGlanceWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "OmpGlance", provider: GlanceProvider()) { entry in
            GlanceWidgetView(entry: entry)
        }
        .configurationDisplayName("What waits on you")
        .description("Questions waiting on you and your open threads in Lantern.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryCircular, .accessoryRectangular])
    }
}

@main
struct OmpWidgetBundle: WidgetBundle {
    var body: some Widget {
        OmpGlanceWidget()
    }
}
