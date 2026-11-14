import SwiftUI

@main
struct LYLAApp: App {
    var body: some Scene {
        WindowGroup { VoiceView() }
    }
}

struct VoiceView: View {
    @StateObject private var voice = VoiceSession()
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    @StateObject private var preview = VoiceSession()
    @State private var showSettings = false
    @AppStorage("ollamaAddress") private var ollamaAddress = "http://localhost:11434"
    @AppStorage("ollamaModel") private var ollamaModel = "llama3.2:latest"
    @AppStorage("useOllama") private var useOllama = true
    @State private var connectionResult: String?
    @State private var connectionCheck: Task<Void, Never>?

    private var ollama: OllamaProvider {
        OllamaProvider(address: ollamaAddress, model: ollamaModel)
    }

    private let amber = Color(red: 1, green: 0.71, blue: 0.37)
    private let surface = Color(red: 0.11, green: 0.10, blue: 0.095)

    var body: some View {
        VStack(spacing: 0) {
            header
            ScrollView {
                VStack(spacing: 20) {
                    orb
                    Text(voice.phase.label)
                        .font(.title2.weight(.semibold))
                        .multilineTextAlignment(.center)
                        .contentTransition(.opacity)

                    if !voice.transcript.isEmpty {
                        message("คุณ", icon: "person.fill") {
                            Text(voice.transcript)
                        }
                    }
                    if !voice.reply.isEmpty {
                        message("LYLA", icon: "waveform") {
                            (Text(voice.spoken).foregroundColor(amber)
                             + Text(voice.unspoken).foregroundColor(.secondary))
                                .accessibilityLabel(voice.reply)
                        }
                    }
                    if let error = voice.error {
                        Label(error, systemImage: "exclamationmark.circle")
                            .foregroundStyle(amber)
                    }
                }
                .padding(.horizontal, 24)
                .padding(.vertical, 20)
                .frame(maxWidth: 520)
                .frame(maxWidth: .infinity)
            }
        }
        .safeAreaInset(edge: .bottom) {
            Button {
                if voice.phase == .idle {
                    voice.provider = useOllama ? ollama : nil
                }
                voice.toggle()
            } label: {
                Label(voice.phase.buttonLabel, systemImage: voice.phase.buttonIcon)
                    .font(.headline)
                    .frame(maxWidth: .infinity, minHeight: 54)
                    .padding(.horizontal, 12)
                    .foregroundStyle(.black)
                    .background(amber, in: Capsule())
            }
            .buttonStyle(.plain)
            .opacity(voice.phase == .preparing ? 0.5 : 1)
            .disabled(voice.phase == .preparing)
            .frame(maxWidth: 460)
            .padding(.horizontal, 24)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity)
            .background(.ultraThinMaterial)
        }
        .background {
            LinearGradient(colors: [.init(red: 0.17, green: 0.105, blue: 0.075), .black],
                           startPoint: .top, endPoint: .bottom)
                .ignoresSafeArea()
        }
        .preferredColorScheme(.dark)
        .sheet(isPresented: $showSettings) { soundSettings }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background {
                voice.cancel()
                preview.cancel()
            }
        }
    }

    private var header: some View {
        HStack {
            Text("LYLA")
                .font(.system(.title2, design: .monospaced, weight: .semibold))
                .tracking(5)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            Button {
                showSettings = true
            } label: {
                Image(systemName: "slider.horizontal.3")
                    .font(.system(size: 19, weight: .medium))
                    .frame(width: 44, height: 44)
                    .background(.white.opacity(0.09), in: Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("ตั้งค่า LYLA")
            .disabled(voice.phase != .idle)
        }
        .padding(.horizontal, 24)
        .padding(.vertical, 8)
    }

    private var soundSettings: some View {
        NavigationStack {
            Form {
                Section("AI") {
                    Toggle("ใช้ Ollama", isOn: $useOllama)
                    if useOllama {
                        TextField("URL ของ Ollama", text: $ollamaAddress)
                            .keyboardType(.URL)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .accessibilityLabel("URL ของ Ollama")
                        TextField("ชื่อโมเดล", text: $ollamaModel)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .accessibilityLabel("ชื่อโมเดล")
                        Button("ทดสอบการเชื่อมต่อ", action: checkConnection)
                            .disabled(connectionCheck != nil)
                        if let connectionResult {
                            Text(connectionResult).foregroundStyle(.secondary)
                        }
                    }
                }
                Section("โทนเสียง") {
                    Picker("โทนเสียง", selection: $voice.tone) {
                        ForEach(VoiceSession.Tone.allCases) { tone in
                            Text(tone.rawValue).tag(tone)
                        }
                    }
                    .pickerStyle(.inline)
                    .labelsHidden()
                    .disabled(preview.phase != .idle)
                }
                Section {
                    Button {
                        if preview.phase == .speaking {
                            preview.cancel()
                        } else {
                            preview.tone = voice.tone
                            preview.previewTone()
                        }
                    } label: {
                        Label(preview.phase == .speaking ? "หยุดฟังตัวอย่าง" : "ลองฟังเสียง",
                              systemImage: preview.phase == .speaking ? "stop.fill" : "play.fill")
                    }
                    if let error = preview.error {
                        Text(error).foregroundStyle(.secondary)
                    }
                }
            }
            .navigationTitle("ตั้งค่า LYLA")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("เสร็จ") { showSettings = false }
                }
            }
            .tint(amber)
        }
        .onChange(of: ollamaAddress) { resetConnectionCheck() }
        .onChange(of: ollamaModel) { resetConnectionCheck() }
        .onChange(of: useOllama) { resetConnectionCheck() }
        .onDisappear {
            preview.cancel()
            resetConnectionCheck()
        }
    }

    private func resetConnectionCheck() {
        connectionCheck?.cancel()
        connectionCheck = nil
        connectionResult = nil
    }

    private func checkConnection() {
        let provider = ollama
        connectionResult = "กำลังทดสอบ…"
        connectionCheck = Task { @MainActor in
            let result: String
            do {
                let models = try await provider.models()
                if models.contains(provider.model) {
                    result = "เชื่อมต่อแล้ว · " + provider.model
                } else {
                    result = models.isEmpty ? "เชื่อมต่อแล้ว แต่ยังไม่มีโมเดล" :
                        "ไม่พบโมเดลที่เลือก · ที่ใช้ได้: " + models.joined(separator: ", ")
                }
            } catch {
                result = OllamaProvider.errorMessage(error)
            }
            guard !Task.isCancelled else { return }
            connectionResult = result
            connectionCheck = nil
        }
    }

    private func message<Content: View>(
        _ name: String, icon: String, @ViewBuilder content: () -> Content
    ) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Label(name, systemImage: icon)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(amber)
            content()
                .font(.body)
                .lineSpacing(5)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .background(surface, in: RoundedRectangle(cornerRadius: 22))
        .overlay {
            RoundedRectangle(cornerRadius: 22).strokeBorder(.white.opacity(0.08))
        }
    }

    private var orb: some View {
        TimelineView(.animation(paused: reduceMotion || voice.phase == .idle)) { context in
            let wave = (sin(context.date.timeIntervalSinceReferenceDate * 5) + 1) / 2
            let activity = reduceMotion ? 0 : voice.phase == .listening ? voice.level :
                voice.phase == .idle ? 0 : wave
            ZStack {
                ForEach(0..<3) { ring in
                    Circle()
                        .strokeBorder(.orange.opacity(0.38 - Double(ring) * 0.1), lineWidth: 1.5)
                        .frame(width: 120 + CGFloat(ring * 30), height: 120 + CGFloat(ring * 30))
                        .scaleEffect(1 + activity * (0.07 + Double(ring) * 0.04))
                }
                Circle()
                    .fill(RadialGradient(colors: [.white, amber, .orange.opacity(0.25)],
                                         center: .init(x: 0.38, y: 0.32),
                                         startRadius: 0, endRadius: 76))
                    .frame(width: 110, height: 110)
                    .shadow(color: .orange.opacity(0.6), radius: 24)
                Image(systemName: voice.phase.buttonIcon)
                    .font(.system(size: 27, weight: .medium))
                    .foregroundStyle(.black)
            }
            .frame(height: 224)
        }
        .accessibilityHidden(true)
    }
}
