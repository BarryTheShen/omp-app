// swift-tools-version: 5.9
import PackageDescription

// DO NOT MODIFY THIS FILE - managed by Capacitor CLI commands
let package = Package(
    name: "CapApp-SPM",
    platforms: [.iOS(.v15)],
    products: [
        .library(
            name: "CapApp-SPM",
            targets: ["CapApp-SPM"])
    ],
    dependencies: [
        .package(url: "https://github.com/ionic-team/capacitor-swift-pm.git", exact: "8.6.3"),
        .package(name: "CapacitorKeyboard", path: "../../../../../node_modules/.bun/@capacitor+keyboard@8.0.6+1d2841335984e9f5/node_modules/@capacitor/keyboard"),
        .package(name: "OmpVault", path: "../../../../../node_modules/.bun/omp-vault@file+apps+ios+plugins+omp-vault+1d2841335984e9f5/node_modules/omp-vault")
    ],
    targets: [
        .target(
            name: "CapApp-SPM",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-swift-pm"),
                .product(name: "Cordova", package: "capacitor-swift-pm"),
                .product(name: "CapacitorKeyboard", package: "CapacitorKeyboard"),
                .product(name: "OmpVault", package: "OmpVault")
            ]
        )
    ]
)
