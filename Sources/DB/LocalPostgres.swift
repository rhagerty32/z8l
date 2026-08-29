import Foundation

enum LocalPostgres {
    private static let brewPrefix = URL(fileURLWithPath: "/opt/homebrew")
    private static let opt = brewPrefix.appendingPathComponent("opt/postgresql@18")

    static func ensureRunning() throws {
        let bin = opt.appendingPathComponent("bin")
        let pgCtl = bin.appendingPathComponent("pg_ctl")
        guard FileManager.default.isExecutableFile(atPath: pgCtl.path) else {
            throw MailDatabaseError.connectionFailed(
                "PostgreSQL 18 is not installed. Run: brew install postgresql@18"
            )
        }
        repairHomebrewLayout()
        let data = dataDirectory()
        try FileManager.default.createDirectory(
            at: data.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
        if !FileManager.default.fileExists(atPath: data.appendingPathComponent("PG_VERSION").path) {
            try run(
                bin.appendingPathComponent("initdb"),
                arguments: ["--locale=en_US.UTF-8", "-E", "UTF-8", data.path],
                label: "initdb"
            )
        }
        if !isReady(bin: bin) {
            let log = data.appendingPathComponent("server.log")
            try run(
                pgCtl,
                arguments: ["-D", data.path, "-l", log.path, "start"],
                label: "pg_ctl start"
            )
        }
        for _ in 0..<40 {
            if isReady(bin: bin) { break }
            Thread.sleep(forTimeInterval: 0.25)
        }
        guard isReady(bin: bin) else {
            throw MailDatabaseError.connectionFailed(
                "Postgres failed to start. See \(data.appendingPathComponent("server.log").path)"
            )
        }
        _ = try? run(bin.appendingPathComponent("createdb"), arguments: ["z8l"], label: "createdb")
        try run(
            bin.appendingPathComponent("psql"),
            arguments: ["-d", "z8l", "-c", "SELECT 1"],
            label: "psql"
        )
    }

    private static func dataDirectory() -> URL {
        if let override = ProcessInfo.processInfo.environment["Z8L_PGDATA"], !override.isEmpty {
            return URL(fileURLWithPath: override)
        }
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Application Support")
        return support.appendingPathComponent("z8l/postgres")
    }

    private static func isReady(bin: URL) -> Bool {
        (try? run(bin.appendingPathComponent("pg_isready"), arguments: ["-q"], label: "pg_isready")) == 0
    }

    private static func repairHomebrewLayout() {
        let fm = FileManager.default
        guard let dest = try? fm.destinationOfSymbolicLink(atPath: opt.path) else { return }
        let cellar = URL(fileURLWithPath: dest, relativeTo: opt.deletingLastPathComponent()).standardizedFileURL
        let share = cellar.appendingPathComponent("share/postgresql")
        let lib = cellar.appendingPathComponent("lib/postgresql")
        let shareLink = brewPrefix.appendingPathComponent("share/postgresql@18")
        let libLink = brewPrefix.appendingPathComponent("lib/postgresql@18")
        if !fm.fileExists(atPath: shareLink.appendingPathComponent("timezone").path) {
            try? fm.createDirectory(at: shareLink.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? fm.removeItem(at: shareLink)
            try? fm.createSymbolicLink(at: shareLink, withDestinationURL: share)
        }
        if !fm.fileExists(atPath: libLink.appendingPathComponent("dict_snowball.dylib").path) {
            try? fm.createDirectory(at: libLink.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? fm.removeItem(at: libLink)
            try? fm.createSymbolicLink(at: libLink, withDestinationURL: lib)
        }
    }

    @discardableResult
    private static func run(_ executable: URL, arguments: [String], label: String) throws -> Int32 {
        let process = Process()
        process.executableURL = executable
        process.arguments = arguments
        let err = Pipe()
        process.standardOutput = Pipe()
        process.standardError = err
        do {
            try process.run()
        } catch {
            throw MailDatabaseError.connectionFailed("\(label) could not start: \(error.localizedDescription)")
        }
        process.waitUntilExit()
        if process.terminationStatus != 0, label != "createdb", label != "pg_isready" {
            let message = String(data: err.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?
                .trimmingCharacters(in: .whitespacesAndNewlines)
            throw MailDatabaseError.connectionFailed(
                message?.isEmpty == false ? message! : "\(label) failed (\(process.terminationStatus))"
            )
        }
        return process.terminationStatus
    }
}
