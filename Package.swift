// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "IPTVMac",
    platforms: [.macOS(.v14)],
    targets: [
        .executableTarget(
            name: "IPTVMac",
            path: "Sources/IPTVMac"
        ),
        .testTarget(
            name: "IPTVMacTests",
            dependencies: ["IPTVMac"],
            path: "Tests/IPTVMacTests"
        ),
    ]
)
