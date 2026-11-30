// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "OmpVault",
    platforms: [.iOS(.v15)],
    products: [
        .library(
            name: "OmpVault",
            targets: ["OmpVaultPlugin"])
    ],
    dependencies: [
        .package(url: "https://github.com/ionic-team/capacitor-swift-pm.git", from: "8.0.0")
    ],
    targets: [
        .target(
            name: "OmpVaultPlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-swift-pm")
            ],
            path: "ios/Sources/OmpVaultPlugin")
    ]
)
