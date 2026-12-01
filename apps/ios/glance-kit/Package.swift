// swift-tools-version: 5.9
// GlanceKit: what the iPhone widget and the Apple Watch app show and do (#112 glance). Its sources are compiled
// straight into the app's targets (the iPhone app, its widget, the watch app; `scripts/glance-targets.rb`); this
// package exists for `swift test` on the Mac runner: the model, the server client against a throwaway server, and
// every view rendered at every size.
import PackageDescription

let package = Package(
    name: "GlanceKit",
    platforms: [.iOS(.v16), .watchOS(.v9), .macOS(.v14)],
    products: [.library(name: "GlanceKit", targets: ["GlanceKit"])],
    targets: [
        .target(name: "GlanceKit", path: "Sources/GlanceKit"),
        .testTarget(name: "GlanceKitTests", dependencies: ["GlanceKit"], path: "Tests/GlanceKitTests"),
    ]
)
