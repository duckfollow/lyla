import GoogleSignIn
import SwiftUI

struct GoogleLibraryScreen: View {
    let play: (PlaybackQueue) -> Void
    @State private var user: GIDGoogleUser?
    @State private var playlists: [GooglePlaylist] = []
    @State private var busy = false
    @State private var issue: String?

    private var configured: Bool {
        guard let id = Bundle.main.object(forInfoDictionaryKey: "GIDClientID") as? String,
              id.hasSuffix(".apps.googleusercontent.com"),
              let urlTypes = Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]]
        else { return false }
        let callback = id.split(separator: ".").reversed().joined(separator: ".")
        return urlTypes.contains { ($0["CFBundleURLSchemes"] as? [String])?.contains(callback) == true }
    }

    var body: some View {
        List {
            if !configured {
                Text("Set up the iOS OAuth client in Xcode to connect your YouTube account.")
            } else if let user {
                Section {
                    if let email = user.profile?.email { Text(email) }
                    Button("Sign out") {
                        GIDSignIn.sharedInstance.signOut()
                        self.user = nil
                        playlists = []
                        issue = nil
                    }
                    .disabled(busy)
                }
                Section("Your playlists") {
                    ForEach(playlists) { playlist in
                        NavigationLink(playlist.snippet.title) {
                            GooglePlaylistScreen(playlist: playlist, user: user, play: play)
                        }
                    }
                    if !busy && issue == nil && playlists.isEmpty {
                        Text("No YouTube playlists found.").foregroundStyle(.secondary)
                    }
                    Button("Refresh playlists") { Task { await load(user) } }
                        .disabled(busy)
                }
            } else {
                Button("Sign in with Google") { Task { await signIn() } }
                    .disabled(busy)
            }
            if busy { ProgressView() }
            if let issue { Text(issue) }
        }
        .navigationTitle("YouTube playlists")
        .task {
            guard configured, user == nil, !busy else { return }
            busy = true
            defer { busy = false }
            if let restored = try? await GIDSignIn.sharedInstance.restorePreviousSignIn(),
               restored.grantedScopes?.contains(GoogleLibraryAPI.scope) == true {
                user = restored
                await load(restored)
            }
        }
    }

    @MainActor
    private func signIn() async {
        guard !busy,
              let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene })
                .first(where: { $0.activationState == .foregroundActive }),
              var presenter = scene.keyWindow?.rootViewController else { return }
        while let presented = presenter.presentedViewController { presenter = presented }

        busy = true
        issue = nil
        defer { busy = false }
        do {
            let result = try await GIDSignIn.sharedInstance.signIn(
                withPresenting: presenter, hint: nil, additionalScopes: [GoogleLibraryAPI.scope]
            )
            guard result.user.grantedScopes?.contains(GoogleLibraryAPI.scope) == true else {
                GIDSignIn.sharedInstance.signOut()
                issue = "Allow read access to YouTube to see your playlists."
                return
            }
            user = result.user
            await load(result.user)
        } catch {
            issue = "Google sign-in could not be completed. Try again."
        }
    }

    @MainActor
    private func load(_ user: GIDGoogleUser) async {
        busy = true
        issue = nil
        defer { busy = false }
        do {
            playlists = try await GoogleLibraryAPI.playlists(for: user)
        } catch is CancellationError {
        } catch {
            issue = error.localizedDescription
        }
    }
}

private struct GooglePlaylistScreen: View {
    let playlist: GooglePlaylist
    let user: GIDGoogleUser
    let play: (PlaybackQueue) -> Void
    @State private var entries: [GooglePlaylistEntry] = []
    @State private var busy = true
    @State private var issue: String?
    @State private var retry = 0

    var body: some View {
        let tracks = entries.compactMap(\.track)
        List {
            if let queue = PlaybackQueue(tracks: tracks) {
                Button("Open playlist queue", systemImage: "play.rectangle") { play(queue) }
            }
            ForEach(Array(tracks.enumerated()), id: \.offset) { index, track in
                Button(track.title) {
                    if let queue = PlaybackQueue(tracks: tracks, start: index) { play(queue) }
                }
            }
            if busy {
                ProgressView()
            } else if let issue {
                Text(issue)
                Button("Try again") { retry += 1 }
            } else if tracks.isEmpty {
                Text("This playlist is empty.").foregroundStyle(.secondary)
            }
        }
        .navigationTitle(playlist.snippet.title)
        .task(id: retry) {
            busy = true
            issue = nil
            defer { busy = false }
            do {
                entries = try await GoogleLibraryAPI.entries(for: playlist, user: user)
            } catch is CancellationError {
            } catch {
                issue = error.localizedDescription
            }
        }
    }
}

private struct GooglePlaylist: Decodable, Identifiable {
    struct Snippet: Decodable { let title: String }
    let id: String
    let snippet: Snippet
}

private struct GooglePlaylistEntry: Decodable, Identifiable {
    struct Snippet: Decodable {
        struct Resource: Decodable { let videoId: String? }
        let title: String
        let resourceId: Resource?
        let videoOwnerChannelTitle: String?
    }
    let id: String
    let snippet: Snippet

    var track: Track? {
        guard let id = snippet.resourceId?.videoId, YouTube.isVideoID(id) else { return nil }
        return Track(id: id, title: snippet.title, channel: snippet.videoOwnerChannelTitle ?? "")
    }
}

enum GoogleLibraryAPI {
    static let scope = "https://www.googleapis.com/auth/youtube.readonly"

    private struct Page<Item: Decodable>: Decodable {
        let items: [Item]
        let nextPageToken: String?
    }

    private struct ErrorEnvelope: Decodable {
        struct APIError: Decodable {
            struct Reason: Decodable { let reason: String? }
            let status: String?
            let errors: [Reason]?
            let details: [Reason]?
        }
        let error: APIError
    }

    private struct RequestFailure: LocalizedError {
        let status: Int?
        let reasons: [String]

        var errorDescription: String? {
            if reasons.contains(where: { ["accessNotConfigured", "SERVICE_DISABLED", "API_DISABLED"].contains($0) }) {
                return "Enable YouTube Data API v3 in the Google Cloud project that owns this iOS OAuth client, then refresh."
            }
            if status == 401 || reasons.contains(where: { ["insufficientPermissions", "ACCESS_TOKEN_SCOPE_INSUFFICIENT"].contains($0) }) {
                return "Sign out, sign in again, and grant LYLA read access to YouTube."
            }
            if status == 429 || reasons.contains(where: { ["quotaExceeded", "dailyLimitExceeded", "rateLimitExceeded"].contains($0) }) {
                return "The YouTube API quota or rate limit was reached. Try again later."
            }
            if reasons.contains("youtubeSignupRequired") {
                return "Open YouTube with this Google account and finish setting up a YouTube channel, then refresh."
            }
            let diagnostics = [status.map { "HTTP \($0)" }, reasons.first].compactMap { $0 }.joined(separator: ", ")
            return diagnostics.isEmpty ? "YouTube could not load this library."
                : "YouTube could not load this library (\(diagnostics))."
        }
    }

    fileprivate static func playlists(for user: GIDGoogleUser) async throws -> [GooglePlaylist] {
        try await fetch("playlists", query: .init(name: "mine", value: "true"), user: user)
    }

    fileprivate static func entries(for playlist: GooglePlaylist, user: GIDGoogleUser) async throws -> [GooglePlaylistEntry] {
        try await fetch("playlistItems", query: .init(name: "playlistId", value: playlist.id), user: user)
    }

    private struct SearchResult: Decodable {
        struct ID: Decodable { let videoId: String }
        struct Snippet: Decodable {
            let title: String
            let channelTitle: String
        }
        let id: ID
        let snippet: Snippet
    }

    struct SearchAuthorizationRequired: LocalizedError {
        var errorDescription: String? { "Sign in from Library → YouTube playlists to search in LYLA." }
    }

    static func search(_ term: String) async throws -> [Track] {
        let signIn = GIDSignIn.sharedInstance
        let user: GIDGoogleUser?
        if let current = signIn.currentUser {
            user = current
        } else if signIn.hasPreviousSignIn() {
            user = try await signIn.restorePreviousSignIn()
        } else {
            user = nil
        }
        guard let user, user.grantedScopes?.contains(scope) == true else {
            throw SearchAuthorizationRequired()
        }

        let results: [SearchResult] = try await fetch(
            "search", parameters: [
                .init(name: "q", value: term), .init(name: "type", value: "video"),
                .init(name: "videoEmbeddable", value: "true"), .init(name: "videoCategoryId", value: "10")
            ], user: user, firstPageOnly: true
        )
        var seen = Set<String>()
        return results.compactMap { result in
            let id = result.id.videoId
            guard YouTube.isVideoID(id), seen.insert(id).inserted else { return nil }
            return Track(id: id, title: result.snippet.title, channel: result.snippet.channelTitle)
        }
    }

    private static func fetch<Item: Decodable>(
        _ endpoint: String, query: URLQueryItem, user: GIDGoogleUser
    ) async throws -> [Item] {
        try await fetch(endpoint, parameters: [query], user: user)
    }

    private static func fetch<Item: Decodable>(
        _ endpoint: String, parameters: [URLQueryItem], user: GIDGoogleUser, firstPageOnly: Bool = false
    ) async throws -> [Item] {
        let authorizedUser = try await user.refreshTokensIfNeeded()
        var result: [Item] = []
        var pageToken: String?
        repeat {
            try Task.checkCancellation()
            var url = URLComponents(string: "https://www.googleapis.com/youtube/v3/\(endpoint)")!
            url.queryItems = [.init(name: "part", value: "snippet"), .init(name: "maxResults", value: firstPageOnly ? "20" : "50")] + parameters
            if let pageToken { url.queryItems?.append(.init(name: "pageToken", value: pageToken)) }
            var request = URLRequest(url: url.url!, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
            request.setValue("Bearer \(authorizedUser.accessToken.tokenString)", forHTTPHeaderField: "Authorization")
            let (data, response) = try await URLSession.shared.data(for: request)
            let status = (response as? HTTPURLResponse)?.statusCode
            guard status == 200 else {
                let error = (try? JSONDecoder().decode(ErrorEnvelope.self, from: data))?.error
                let reasons = (error?.details ?? []).compactMap(\.reason) + (error?.errors ?? []).compactMap(\.reason)
                throw RequestFailure(status: status, reasons: reasons + [error?.status].compactMap { $0 })
            }
            let page = try JSONDecoder().decode(Page<Item>.self, from: data)
            result.append(contentsOf: page.items)
            pageToken = firstPageOnly ? nil : page.nextPageToken
        } while pageToken != nil
        return result
    }
}
