import AVFAudio
import Darwin
import Foundation
import Speech
#if canImport(FluidAudio)
import FluidAudio
#endif

/// Streaming on-device dictation. Stdin is little-endian frames: a UInt32 byte
/// count, then that many Float32 samples at 16 kHz, mono. A zero count ends
/// the session. Stdout is one JSON object per line.

private let inputRate: Double = 16_000

private enum SpeechFailure: LocalizedError {
    case unavailable
    case unsupportedLocale
    case noAudioFormat
    case missingModelDir

    var errorDescription: String? {
        switch self {
        case .unavailable:
            "On-device dictation is not available on this Mac."
        case .unsupportedLocale:
            "On-device dictation is not available for this language."
        case .noAudioFormat:
            "On-device dictation could not open an audio format."
        case .missingModelDir:
            "The Parakeet model folder is missing."
        }
    }
}

private func emit(_ payload: [String: Any]) {
    guard JSONSerialization.isValidJSONObject(payload),
          let data = try? JSONSerialization.data(withJSONObject: payload),
          let line = String(data: data, encoding: .utf8) else { return }
    print(line)
    fflush(stdout)
}

private func argumentValue(_ name: String) -> String? {
    let args = CommandLine.arguments
    guard let index = args.firstIndex(of: name), index + 1 < args.count else { return nil }
    return args[index + 1]
}

@main
struct SpeechCLI {
    static func main() async {
        if CommandLine.arguments.contains("--status") {
            await printStatus()
            return
        }
        let engine = argumentValue("--engine") ?? "apple"
        if engine == "parakeet" {
            await listenParakeet(modelDir: argumentValue("--model-dir"))
            return
        }
        do {
            try await listen()
        } catch {
            let message = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            emit(["type": "error", "message": message])
            emit(["type": "end"])
            exit(1)
        }
    }

    static func printStatus() async {
        guard #available(macOS 26.0, *) else {
            emit([
                "available": false,
                "help": "On-device dictation needs macOS 26.",
            ])
            return
        }
        let locale = await DictationTranscriber.supportedLocale(equivalentTo: .current)
        if locale == nil {
            emit([
                "available": false,
                "help": "On-device dictation is not available for this language.",
            ])
            return
        }
        emit([
            "available": true,
            "help": "Dictation stays on this Mac. The speech model downloads the first time you use it.",
        ])
    }

    static func listenParakeet(modelDir: String?) async {
        guard let modelDir, !modelDir.isEmpty else {
            emit(["type": "fallback", "message": SpeechFailure.missingModelDir.errorDescription ?? "missing model"])
            emit(["type": "end"])
            return
        }
        #if canImport(FluidAudio)
        do {
            try await runParakeet(modelDir: modelDir)
        } catch {
            let message = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            emit(["type": "fallback", "message": message])
            emit(["type": "end"])
        }
        #else
        emit(["type": "fallback", "message": "This helper was built without Parakeet."])
        emit(["type": "end"])
        #endif
    }

    #if canImport(FluidAudio)
    static func runParakeet(modelDir: String) async throws {
        emit(["type": "phase", "message": "Loading enhanced dictation…"])
        let directory = URL(fileURLWithPath: modelDir, isDirectory: true)
        let models = try AsrModels.loadLocal(from: directory, version: .v3)
        let manager = AsrManager()
        try await manager.loadModels(models)

        // Keep the loaded model warm. A zero-length frame ends one session;
        // stdin EOF ends the helper. The next session starts without a reload.
        let stdin = StdinReader()
        while true {
            let collector = SampleCollector()
            let reader = DispatchQueue(label: "z8l.speech.stdin")
            let closed = SessionFlag()
            reader.async {
                let ended = stdin.readSampleFrames { samples in
                    collector.append(samples)
                }
                if ended == .closed { closed.set() }
                collector.finish()
            }

            emit(["type": "ready"])
            var lastCount = 0
            var lastText = ""
            while !collector.isFinished || collector.count > lastCount {
                let snapshot = collector.snapshot()
                if snapshot.samples.count >= 4_800 && (snapshot.samples.count - lastCount >= 8_000 || snapshot.finished) {
                    lastCount = snapshot.samples.count
                    do {
                        var state = TdtDecoderState.make()
                        let result = try await manager.transcribe(snapshot.samples, decoderState: &state)
                        let text = result.text.trimmingCharacters(in: .whitespacesAndNewlines)
                        if text != lastText {
                            lastText = text
                            emit(["type": "result", "text": text, "final": snapshot.finished])
                        } else if snapshot.finished {
                            emit(["type": "result", "text": text, "final": true])
                        }
                    } catch {
                        if snapshot.finished { throw error }
                    }
                } else if snapshot.finished {
                    if !lastText.isEmpty {
                        emit(["type": "result", "text": lastText, "final": true])
                    }
                    break
                } else {
                    try await Task.sleep(nanoseconds: 200_000_000)
                }
                if snapshot.finished { break }
            }
            emit(["type": "end"])
            if closed.value { break }
        }
    }
    #endif

    static func listen() async throws {
        guard #available(macOS 26.0, *) else { throw SpeechFailure.unavailable }
        guard let locale = await DictationTranscriber.supportedLocale(equivalentTo: .current) else {
            throw SpeechFailure.unsupportedLocale
        }
        let transcriber = DictationTranscriber(
            locale: locale,
            contentHints: [],
            transcriptionOptions: [.punctuation],
            reportingOptions: [.volatileResults, .frequentFinalization],
            attributeOptions: []
        )
        try await installAssets(for: transcriber)
        guard let target = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else {
            throw SpeechFailure.noAudioFormat
        }
        let inputFormat = AVAudioFormat(
            commonFormat: .pcmFormatFloat32,
            sampleRate: inputRate,
            channels: 1,
            interleaved: false
        )
        guard let inputFormat else { throw SpeechFailure.noAudioFormat }
        let converter = formatsMatch(inputFormat, target) ? nil : AVAudioConverter(from: inputFormat, to: target)
        converter?.primeMethod = .none
        if converter == nil && !formatsMatch(inputFormat, target) {
            throw SpeechFailure.noAudioFormat
        }

        let analyzer = SpeechAnalyzer(
            modules: [transcriber],
            options: SpeechAnalyzer.Options(priority: .userInitiated, modelRetention: .whileInUse)
        )
        try await analyzer.prepareToAnalyze(in: target)

        let (stream, continuation) = AsyncStream<AnalyzerInput>.makeStream()
        let results = Task {
            for try await result in transcriber.results {
                let piece = String(result.text.characters)
                emit([
                    "type": "result",
                    "text": piece,
                    "final": result.isFinal,
                ])
            }
        }

        let reader = DispatchQueue(label: "z8l.speech.stdin")
        let stdin = StdinReader()
        reader.async {
            stdin.readFrames(format: inputFormat, target: target, converter: converter, continuation: continuation)
            continuation.finish()
        }

        emit(["type": "ready"])
        do {
            try await analyzer.start(inputSequence: stream)
            try await analyzer.finalizeAndFinishThroughEndOfInput()
            try await results.value
        } catch {
            continuation.finish()
            results.cancel()
            throw error
        }
        emit(["type": "end"])
    }

    @available(macOS 26.0, *)
    static func installAssets(for transcriber: DictationTranscriber) async throws {
        let modules: [any SpeechModule] = [transcriber]
        switch await AssetInventory.status(forModules: modules) {
        case .unsupported:
            throw SpeechFailure.unavailable
        case .installed:
            return
        case .supported, .downloading:
            guard let request = try await AssetInventory.assetInstallationRequest(supporting: modules) else { return }
            emit(["type": "phase", "message": "Downloading the speech model…"])
            // AssetInstallationRequest is ProgressReporting; stream real
            // fractionCompleted so the UI bar is determinate when possible.
            let observation = request.progress.observe(\.fractionCompleted, options: [.initial, .new]) { progress, _ in
                if progress.totalUnitCount > 0 {
                    emit([
                        "type": "phase",
                        "message": "Downloading the speech model…",
                        "progress": min(1, max(0, progress.fractionCompleted)),
                    ])
                }
            }
            defer { observation.invalidate() }
            try await request.downloadAndInstall()
            emit(["type": "phase", "message": "Downloading the speech model…", "progress": 1])
        @unknown default:
            throw SpeechFailure.unavailable
        }
    }
}

private final class SessionFlag: @unchecked Sendable {
    private let lock = NSLock()
    private var closed = false

    var value: Bool {
        lock.lock()
        defer { lock.unlock() }
        return closed
    }

    func set() {
        lock.lock()
        closed = true
        lock.unlock()
    }
}

private final class SampleCollector: @unchecked Sendable {
    private let lock = NSLock()
    private var samples: [Float] = []
    private var finished = false
    private let cap = 16_000 * 60 * 10

    var count: Int {
        lock.lock()
        defer { lock.unlock() }
        return samples.count
    }

    var isFinished: Bool {
        lock.lock()
        defer { lock.unlock() }
        return finished
    }

    func append(_ next: [Float]) {
        lock.lock()
        if samples.count < cap {
            let room = cap - samples.count
            samples.append(contentsOf: next.prefix(room))
        }
        lock.unlock()
    }

    func finish() {
        lock.lock()
        finished = true
        lock.unlock()
    }

    func snapshot() -> (samples: [Float], finished: Bool) {
        lock.lock()
        defer { lock.unlock() }
        return (samples, finished)
    }
}

private func formatsMatch(_ lhs: AVAudioFormat, _ rhs: AVAudioFormat) -> Bool {
    lhs.sampleRate == rhs.sampleRate && lhs.channelCount == rhs.channelCount && lhs.commonFormat == rhs.commonFormat
}

private enum SampleReadEnd {
    case session
    case closed
}

/// Pipe reads must return as soon as any bytes arrive. FileHandle can wait
/// for a full buffer or EOF, so a 4-byte end frame would sit unread until
/// stdin closed. POSIX read() returns the bytes already in the pipe.
private final class StdinReader {
    private var pending = Data()

    func readSampleFrames(onFrame: ([Float]) -> Void) -> SampleReadEnd {
        while true {
            switch consumeFrame() {
            case .needMore:
                guard let chunk = readAvailable(), !chunk.isEmpty else { return .closed }
                pending.append(chunk)
            case .frame(let payload):
                onFrame(samples(from: payload))
            case .session:
                return .session
            case .closed:
                return .closed
            }
        }
    }

    func readFrames(
        format: AVAudioFormat,
        target: AVAudioFormat,
        converter: AVAudioConverter?,
        continuation: AsyncStream<AnalyzerInput>.Continuation
    ) {
        while true {
            switch consumeFrame() {
            case .needMore:
                guard let chunk = readAvailable(), !chunk.isEmpty else { return }
                pending.append(chunk)
            case .frame(let payload):
                guard let buffer = pcmBuffer(payload, format: format) else { continue }
                guard let input = converted(buffer, target: target, converter: converter) else { continue }
                continuation.yield(AnalyzerInput(buffer: input))
            case .session, .closed:
                return
            }
        }
    }

    private enum FrameResult {
        case needMore
        case frame(Data)
        case session
        case closed
    }

    private func consumeFrame() -> FrameResult {
        guard pending.count >= 4 else { return .needMore }
        let start = pending.startIndex
        let headerEnd = pending.index(start, offsetBy: 4)
        let byteCount = Int(readUInt32LE(pending.subdata(in: start..<headerEnd)))
        if byteCount == 0 {
            pending.removeFirst(4)
            return .session
        }
        if byteCount % MemoryLayout<Float>.size != 0 || byteCount > 256 * 1024 {
            return .closed
        }
        let frameBytes = 4 + byteCount
        if pending.count < frameBytes { return .needMore }
        let frameEnd = pending.index(start, offsetBy: frameBytes)
        let payload = pending.subdata(in: headerEnd..<frameEnd)
        pending.removeFirst(frameBytes)
        return .frame(payload)
    }

    private func readAvailable() -> Data? {
        var buffer = [UInt8](repeating: 0, count: 64 * 1024)
        let count = buffer.withUnsafeMutableBytes { raw -> Int in
            guard let base = raw.baseAddress else { return -1 }
            return Darwin.read(STDIN_FILENO, base, raw.count)
        }
        if count < 0 { return nil }
        if count == 0 { return Data() }
        return Data(buffer.prefix(count))
    }

    private func samples(from payload: Data) -> [Float] {
        let count = payload.count / MemoryLayout<Float>.size
        var samples = [Float](repeating: 0, count: count)
        payload.withUnsafeBytes { raw in
            guard let base = raw.bindMemory(to: Float.self).baseAddress else { return }
            samples.withUnsafeMutableBufferPointer { dest in
                dest.baseAddress?.update(from: base, count: count)
            }
        }
        return samples
    }
}

private func readUInt32LE(_ data: Data) -> UInt32 {
    var value: UInt32 = 0
    _ = withUnsafeMutableBytes(of: &value) { raw in
        data.copyBytes(to: raw)
    }
    return UInt32(littleEndian: value)
}

private func pcmBuffer(_ data: Data, format: AVAudioFormat) -> AVAudioPCMBuffer? {
    let count = data.count / MemoryLayout<Float>.size
    guard count > 0, data.count % MemoryLayout<Float>.size == 0 else { return nil }
    guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(count)),
          let channel = buffer.floatChannelData else { return nil }
    buffer.frameLength = AVAudioFrameCount(count)
    data.withUnsafeBytes { raw in
        guard let base = raw.bindMemory(to: Float.self).baseAddress else { return }
        channel[0].update(from: base, count: count)
    }
    return buffer
}

private func converted(
    _ buffer: AVAudioPCMBuffer,
    target: AVAudioFormat,
    converter: AVAudioConverter?
) -> AVAudioPCMBuffer? {
    guard let converter else { return buffer }
    let ratio = target.sampleRate / buffer.format.sampleRate
    let capacity = AVAudioFrameCount((Double(buffer.frameLength) * ratio).rounded(.up)) + 32
    guard let output = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: max(capacity, 1)) else { return nil }
    var error: NSError?
    var fed = false
    converter.convert(to: output, error: &error) { _, status in
        if fed {
            status.pointee = .noDataNow
            return nil
        }
        fed = true
        status.pointee = .haveData
        return buffer
    }
    if error != nil || output.frameLength == 0 {
        return nil
    }
    return output
}
