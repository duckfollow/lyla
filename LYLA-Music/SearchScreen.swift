import SwiftUI

struct SearchScreen: View {
    let play: (PlaybackQueue) -> Void
    @State private var query = ""
    @State private var results: [Track] = []
    @State private var submitted: String?
    @State private var issue: String?
    @State private var searching = false
    @State private var searchTask: Task<Void, Never>?
    @FocusState private var editing: Bool

    var body: some View {
        Form {
            Section {
                TextField("Song, artist, or video", text: $query)
                    .focused($editing)
                    .submitLabel(.search)
                    .onSubmit(searchInLYLA)
                Button("Search in LYLA", systemImage: "magnifyingglass", action: searchInLYLA)
                    .disabled(query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || searching)
            }

            if let submitted {
                Section("Results for \(submitted)") {
                    if searching {
                        ProgressView("Searching YouTube…")
                    } else if let issue {
                        Text(issue)
                    } else if results.isEmpty {
                        Text("No embeddable music videos found.").foregroundStyle(.secondary)
                    }
                    ForEach(Array(results.enumerated()), id: \.element.id) { index, track in
                        Button {
                            if let queue = PlaybackQueue(tracks: results, start: index) { play(queue) }
                        } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(track.title)
                                Text(track.channel).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }

        }
        .navigationTitle("Search")
        .onDisappear {
            searchTask?.cancel()
            if searching { submitted = nil }
            searching = false
        }
    }

    private func searchInLYLA() {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !term.isEmpty, !searching else { return }
        editing = false
        submitted = term
        results = []
        issue = nil
        searching = true
        searchTask = Task {
            do {
                let found = try await GoogleLibraryAPI.search(term)
                guard !Task.isCancelled else { return }
                results = found
            } catch {
                guard !Task.isCancelled else { return }
                issue = error.localizedDescription
            }
            searching = false
        }
    }
}
