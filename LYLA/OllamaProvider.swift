import Foundation

protocol ReplyProvider {
    func reply(to prompt: String) async throws -> String
}

struct OllamaProvider: ReplyProvider {
    var address: String
    var model: String

    private struct Message: Codable {
        let role: String
        let content: String
    }

    private struct ChatRequest: Encodable {
        let model: String
        let messages: [Message]
        let stream = false
        let options = ["num_predict": 180]
    }

    private struct ChatResponse: Decodable {
        let message: Message
    }

    private struct TagsResponse: Decodable {
        struct Model: Decodable { let name: String }
        let models: [Model]
    }

    func reply(to prompt: String) async throws -> String {
        var request = URLRequest(url: try endpoint("chat"), timeoutInterval: 120)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(ChatRequest(model: model, messages: [
            Message(role: "system", content: "คุณคือไลลา ผู้ช่วยเสียงภาษาไทย ตอบเป็นภาษาไทยอย่างเป็นธรรมชาติและกระชับ ใช้ข้อความธรรมดาสำหรับอ่านออกเสียง คุณไม่มีสิทธิ์เข้าถึงหรือสั่งงานแอปอื่น"),
            Message(role: "user", content: prompt)
        ]))
        let data = try await send(request)
        let answer = try JSONDecoder().decode(ChatResponse.self, from: data)
            .message.content.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !answer.isEmpty else { throw ConnectionError("Ollama ส่งคำตอบว่างกลับมา") }
        return answer
    }

    func models() async throws -> [String] {
        let data = try await send(URLRequest(url: try endpoint("tags"), timeoutInterval: 8))
        return try JSONDecoder().decode(TagsResponse.self, from: data).models.map(\.name)
    }

    private func endpoint(_ action: String) throws -> URL {
        let value = address.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: value), let host = url.host, !host.isEmpty,
              url.scheme == "http" || url.scheme == "https",
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil else {
            throw ConnectionError("ใส่ URL ของ Ollama เช่น http://localhost:11434")
        }
        return url.appendingPathComponent("api").appendingPathComponent(action)
    }

    private func send(_ request: URLRequest) async throws -> Data {
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw ConnectionError("Ollama ส่งคำตอบที่อ่านไม่ได้")
        }
        guard (200..<300).contains(http.statusCode) else {
            if http.statusCode == 404 {
                throw ConnectionError("ไม่พบโมเดลหรือ API ตรวจสอบชื่อโมเดลและ URL ของ Ollama")
            }
            throw ConnectionError("Ollama ตอบกลับด้วยรหัส \(http.statusCode)")
        }
        return data
    }

    struct ConnectionError: LocalizedError {
        let errorDescription: String?
        init(_ message: String) { errorDescription = message }
    }

    static func errorMessage(_ error: Error) -> String {
        if let error = error as? ConnectionError {
            return error.localizedDescription
        }
        if let error = error as? URLError, error.code == .timedOut {
            return "Ollama ใช้เวลาตอบนานเกินไป ลองอีกครั้งหรือเลือกโมเดลเล็กลง"
        }
        if error is DecodingError {
            return "อ่านคำตอบจาก Ollama ไม่ได้ ตรวจสอบ URL ของเซิร์ฟเวอร์"
        }
        return "ติดต่อ Ollama ไม่ได้ ตรวจสอบ URL, Wi‑Fi และสิทธิ์เครือข่ายภายใน"
    }
}
