import AVFoundation
import Speech
import SwiftUI

final class VoiceSession: NSObject, ObservableObject, AVSpeechSynthesizerDelegate {
    enum Tone: String, CaseIterable, Identifiable {
        case natural = "ธรรมชาติ"
        case bright = "สดใส"
        case calm = "สุขุม"

        var id: Self { self }

        func apply(to utterance: AVSpeechUtterance) {
            switch self {
            case .natural:
                break
            case .bright:
                utterance.pitchMultiplier = 1.18
                utterance.rate = AVSpeechUtteranceDefaultSpeechRate + 0.04
            case .calm:
                utterance.pitchMultiplier = 0.88
                utterance.rate = AVSpeechUtteranceDefaultSpeechRate - 0.07
            }
        }
    }

    @Published var tone: Tone = .natural

    func previewTone() {
        guard phase == .idle else { return }
        error = nil
        transcript = ""
        speak("สวัสดีค่ะ ไลลาพร้อมฟังแล้วค่ะ")
    }

    enum Phase: Equatable {
        case idle, preparing, listening, processing, speaking

        var label: String {
            switch self {
            case .idle: "พร้อมฟัง"
            case .preparing: "กำลังเปิดไมโครโฟน"
            case .listening: "กำลังฟัง…"
            case .processing: "กำลังประมวลผล…"
            case .speaking: "LYLA กำลังตอบ"
            }
        }

        var buttonLabel: String {
            switch self {
            case .idle, .preparing: "แตะเพื่อพูด"
            case .listening: "พูดเสร็จแล้ว"
            case .processing: "ยกเลิก"
            case .speaking: "หยุดพูด"
            }
        }

        var buttonIcon: String {
            switch self {
            case .idle, .preparing: "mic"
            case .listening: "waveform"
            case .processing: "ellipsis"
            case .speaking: "speaker.wave.2"
            }
        }
    }

    @Published private(set) var phase = Phase.idle
    @Published private(set) var transcript = ""
    @Published private(set) var reply = ""
    @Published private(set) var spokenLength = 0
    @Published private(set) var level = 0.0
    @Published private(set) var error: String?

    var spoken: String { (reply as NSString).substring(to: spokenLength) }
    var unspoken: String { (reply as NSString).substring(from: spokenLength) }

    private let engine = AVAudioEngine()
    private let synthesizer = AVSpeechSynthesizer()
    private let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "th-TH"))
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var recognition: SFSpeechRecognitionTask?
    private var utterance: AVSpeechUtterance?
    private var tapInstalled = false
    private var sessionActive = false
    var provider: (any ReplyProvider)?
    private var replyTask: Task<Void, Never>?
    private var turn = UUID()

    override init() {
        super.init()
        synthesizer.delegate = self
    }

    func toggle() {
        switch phase {
        case .idle:
            error = nil
            transcript = ""
            spokenLength = 0
            reply = ""
            phase = .preparing
            let currentTurn = turn
            Task { @MainActor in
                await prepare(currentTurn)
            }
        case .listening:
            stopCapture()
            phase = .processing
            request?.endAudio()
            let currentTurn = turn
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
                guard let self, self.turn == currentTurn, self.phase == .processing else { return }
                self.respond()
            }
        case .processing, .speaking:
            cancel()
        case .preparing:
            break
        }
    }

    @MainActor
    private func prepare(_ currentTurn: UUID) async {
        let speech = await withCheckedContinuation { continuation in
            SFSpeechRecognizer.requestAuthorization {
                continuation.resume(returning: $0)
            }
        }
        guard turn == currentTurn else { return }
        guard speech == .authorized else {
            fail("เปิดสิทธิ์การรู้จำเสียงให้ LYLA ในการตั้งค่า")
            return
        }
        let microphone = await AVAudioApplication.requestRecordPermission()
        guard turn == currentTurn else { return }
        guard microphone else {
            fail("เปิดสิทธิ์ไมโครโฟนให้ LYLA ในการตั้งค่า")
            return
        }
        guard let recognizer, recognizer.isAvailable else {
            fail("การรู้จำเสียงภาษาไทยยังไม่พร้อมใช้งาน ลองใหม่อีกครั้ง")
            return
        }
        do {
            try listen(with: recognizer, turn: currentTurn)
        } catch {
            fail("เปิดไมโครโฟนไม่ได้ ลองใหม่อีกครั้ง")
        }
    }

    private func listen(with recognizer: SFSpeechRecognizer, turn currentTurn: UUID) throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .default, options: .defaultToSpeaker)
        try session.setActive(true)
        sessionActive = true

        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.requiresOnDeviceRecognition = recognizer.supportsOnDeviceRecognition
        self.request = request

        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else {
            fail("ไม่พบไมโครโฟนที่พร้อมใช้งาน")
            return
        }
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
            request.append(buffer)
            guard let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return }
            let count = Int(buffer.frameLength)
            var power: Float = 0
            for index in 0..<count { power += samples[index] * samples[index] }
            let level = min(1, Double(sqrt(power / Float(count))) * 12)
            DispatchQueue.main.async { [weak self] in
                guard let self, self.turn == currentTurn, self.phase == .listening else { return }
                self.level = self.level * 0.55 + level * 0.45
            }
        }
        tapInstalled = true
        recognition = recognizer.recognitionTask(with: request) { [weak self] result, error in
            DispatchQueue.main.async {
                guard let self, self.turn == currentTurn,
                      self.phase == .listening || self.phase == .processing else { return }
                if let result { self.transcript = result.bestTranscription.formattedString }
                if result?.isFinal == true || (error != nil && self.phase == .processing) {
                    self.respond()
                } else if error != nil {
                    self.fail("ถอดเสียงไม่สำเร็จ ลองพูดอีกครั้ง")
                }
            }
        }
        engine.prepare()
        try engine.start()
        phase = .listening
    }

    private func respond() {
        guard replyTask == nil else { return }
        stopRecognition()
        deactivateAudio()
        guard !transcript.isEmpty else {
            fail("ยังไม่ได้ยินคำพูด ลองใหม่อีกครั้ง")
            return
        }

        guard let provider else {
            speak("ได้ยินแล้วค่ะ คุณพูดว่า " + transcript)
            return
        }

        phase = .processing
        let currentTurn = turn
        let prompt = transcript
        replyTask = Task { @MainActor [weak self] in
            do {
                let answer = try await provider.reply(to: prompt)
                guard let self, self.turn == currentTurn else { return }
                self.replyTask = nil
                self.speak(answer)
            } catch {
                guard let self, self.turn == currentTurn else { return }
                self.fail(OllamaProvider.errorMessage(error))
            }
        }
    }

    private func speak(_ message: String) {
        spokenLength = 0
        reply = message
        guard let voice = AVSpeechSynthesisVoice(language: "th-TH") else {
            fail("ไม่พบเสียงภาษาไทยสำหรับอ่านคำตอบ")
            return
        }
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .spokenAudio)
            try session.setActive(true)
            sessionActive = true
        } catch {
            fail("เปิดอุปกรณ์เล่นเสียงไม่ได้ ลองตรวจการตั้งค่าเสียง")
            return
        }
        let utterance = AVSpeechUtterance(string: reply)
        utterance.voice = voice
        tone.apply(to: utterance)
        self.utterance = utterance
        phase = .speaking
        synthesizer.speak(utterance)
    }

    func cancel() {
        turn = UUID()
        replyTask?.cancel()
        replyTask = nil
        stopRecognition()
        utterance = nil
        synthesizer.stopSpeaking(at: .immediate)
        deactivateAudio()
        phase = .idle
    }

    private func fail(_ message: String) {
        cancel()
        error = message
    }

    private func stopCapture() {
        if engine.isRunning { engine.stop() }
        if tapInstalled {
            engine.inputNode.removeTap(onBus: 0)
            tapInstalled = false
        }
        level = 0
    }

    private func stopRecognition() {
        stopCapture()
        recognition?.cancel()
        recognition = nil
        request = nil
    }

    private func deactivateAudio() {
        guard sessionActive else { return }
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        sessionActive = false
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer,
                           willSpeakRangeOfSpeechString range: NSRange,
                           utterance: AVSpeechUtterance) {
        DispatchQueue.main.async {
            guard self.utterance === utterance else { return }
            self.spokenLength = min(NSMaxRange(range), (self.reply as NSString).length)
        }
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        DispatchQueue.main.async {
            guard self.utterance === utterance else { return }
            self.spokenLength = (self.reply as NSString).length
            self.cancel()
        }
    }
}
