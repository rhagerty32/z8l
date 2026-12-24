// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "z8l-speech",
    platforms: [
        .macOS("26.0"),
    ],
    products: [
        .executable(name: "z8l-speech", targets: ["z8l-speech"]),
    ],
    dependencies: [
        .package(url: "https://github.com/FluidInference/FluidAudio.git", exact: "0.18.8"),
    ],
    targets: [
        .executableTarget(
            name: "z8l-speech",
            dependencies: [
                .product(name: "FluidAudio", package: "FluidAudio"),
            ],
            path: "..",
            exclude: [
                "AppIcon.swift",
                "ReplyDraftCLI.swift",
                "SnoozeNotify.swift",
                "speech-cli",
            ],
            sources: ["SpeechCLI.swift"]
        ),
    ]
)
