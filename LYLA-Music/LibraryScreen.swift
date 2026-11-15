import SwiftUI
import SwiftData

struct LibraryScreen: View {
    let play: (PlaybackQueue) -> Void
    @Environment(\.modelContext) private var context
    @Query private var videos: [SavedVideo]
    @Query(sort: \Playlist.created) private var playlists: [Playlist]
    @State private var adding = false
    @State private var name = ""
    @State private var saveFailed = false

    var body: some View {
        let favorites = videos.filter(\.favorite)
        let favoriteTracks = favorites.map { Track.saved($0.videoID) }
        List {
            Section {
                NavigationLink {
                    GoogleLibraryScreen(play: play)
                } label: {
                    Label("YouTube playlists", systemImage: "play.rectangle")
                }
            }
            Section("Favorites") {
                if favorites.isEmpty { Text("Favorite a video in Now Playing.").foregroundStyle(.secondary) }
                ForEach(Array(favoriteTracks.enumerated()), id: \.element.id) { index, track in
                    Button {
                        if let queue = PlaybackQueue(tracks: favoriteTracks, start: index) { play(queue) }
                    } label: {
                        Label(track.title, systemImage: "play.rectangle")
                    }
                }
                .onDelete { offsets in
                    for index in offsets { context.delete(favorites[index]) }
                    save()
                }
            }
            Section("Playlists") {
                if playlists.isEmpty { Text("Create a playlist to collect videos.").foregroundStyle(.secondary) }
                ForEach(playlists) { playlist in
                    NavigationLink(playlist.name) {
                        PlaylistScreen(playlist: playlist, play: play)
                    }
                }
                .onDelete { offsets in
                    for index in offsets { context.delete(playlists[index]) }
                    save()
                }
            }
        }
        .navigationTitle("Library")
        .toolbar {
            Button("New playlist", systemImage: "plus") {
                name = ""
                adding = true
            }
        }
        .alert("New playlist", isPresented: $adding) {
            TextField("Name", text: $name)
            Button("Cancel", role: .cancel) {}
            Button("Create") {
                let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !name.isEmpty else { return }
                context.insert(Playlist(name: name))
                save()
            }
        }
        .alert("Could not save changes", isPresented: $saveFailed) { Button("OK", role: .cancel) {} }
    }

    private func save() {
        do { try context.save() }
        catch {
            context.rollback()
            saveFailed = true
        }
    }
}

private struct PlaylistScreen: View {
    let playlist: Playlist
    let play: (PlaybackQueue) -> Void
    @Environment(\.modelContext) private var context
    @State private var saveFailed = false

    var body: some View {
        let tracks = playlist.videoIDs.map(Track.saved)
        List {
            if let queue = PlaybackQueue(tracks: tracks) {
                Button("Open playlist queue", systemImage: "play.rectangle") { play(queue) }
            }
            if tracks.isEmpty {
                Text("Add a video from Now Playing.").foregroundStyle(.secondary)
            }
            ForEach(Array(tracks.enumerated()), id: \.element.id) { index, track in
                Button {
                    if let queue = PlaybackQueue(tracks: tracks, start: index) { play(queue) }
                } label: {
                    Label(track.title, systemImage: "play.rectangle")
                }
            }
            .onDelete { offsets in
                playlist.videoIDs.remove(atOffsets: offsets)
                do { try context.save() }
                catch {
                    context.rollback()
                    saveFailed = true
                }
            }
        }
        .navigationTitle(playlist.name)
        .alert("Could not save changes", isPresented: $saveFailed) { Button("OK", role: .cancel) {} }
    }
}

extension Track {
    static func saved(_ id: String) -> Track {
        Track(id: id, title: "Video · \(id)", channel: "")
    }
}

struct NowPlaying: View {
    let queue: PlaybackQueue
    private enum RepeatMode: String, CaseIterable {
        case off = "Off"
        case all = "Queue"
        case one = "One"
    }

    @State private var index: Int
    @State private var shuffledOrder: [Int]?
    @State private var repeatMode = RepeatMode.off
    @State private var playerRevision = UUID()
    @State private var startPlaying = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @Environment(\.modelContext) private var context
    @Query private var videos: [SavedVideo]
    @Query(sort: \Playlist.created) private var playlists: [Playlist]
    @AppStorage("playerStyle") private var style = PlayerStyle.vinyl
    @State private var playing = false
    @State private var buffering = false
    @State private var playerReady = false
    @State private var command: YouTubePlayer.Command?
    @State private var playerError: Int?
    @State private var saveFailed = false

    init(queue: PlaybackQueue) {
        self.queue = queue
        _index = State(initialValue: queue.start)
    }

    private var track: Track { queue.tracks[index] }
    private var order: [Int] { shuffledOrder ?? Array(queue.tracks.indices) }
    private var position: Int { order.firstIndex(of: index) ?? 0 }
    private var nextIndex: Int? {
        let next = position + 1
        return order.indices.contains(next) ? order[next] : (repeatMode == .all ? order.first : nil)
    }
    private var favorite: SavedVideo? { videos.first { $0.videoID == track.id && $0.favorite } }

    var body: some View {
        NavigationStack {
            GeometryReader { geometry in
                let videoHeight = max(200, geometry.size.width * 9 / 16)
                VStack(spacing: 0) {
                    if phase == .active {
                        YouTubePlayer(id: track.id, playWhenVisible: startPlaying, command: command,
                                      onReady: { [playerRevision] in
                                if playerRevision == self.playerRevision { playerReady = true }
                            }, onState: { [playerRevision] state in
                                handlePlayerState(state, revision: playerRevision)
                            }, onError: { [playerRevision] code in
                                handlePlayerError(code, revision: playerRevision)
                            })
                        .id(playerRevision)
                        .frame(width: geometry.size.width, height: videoHeight)
                        .accessibilityLabel("YouTube video player")
                    }

                    ScrollView {
                        VStack(alignment: .leading, spacing: 16) {
                            VStack(spacing: 12) {
                                PlayerArt(style: style, playing: playing)
                                    .frame(maxWidth: .infinity)
                                Picker("Player artwork", selection: $style) {
                                    ForEach(PlayerStyle.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                                }
                                .pickerStyle(.segmented)
                            }
                            .padding(14)
                            .background(.white.opacity(0.65), in: .rect(cornerRadius: 18))

                            Text(track.title)
                                .font(.system(.title2, design: .serif, weight: .semibold))
                                .accessibilityAddTraits(.isHeader)
                            if !track.channel.isEmpty {
                                Text(track.channel).font(.subheadline).foregroundStyle(.secondary)
                            }
                            if let playerError {
                                Text("YouTube couldn’t play this embed (\(playerError)).").font(.callout)
                            }
                            transport
                            queueOptions
                            Divider()

                            HStack {
                                Button {
                                    if let favorite {
                                        context.delete(favorite)
                                    } else {
                                        let video = SavedVideo(videoID: track.id)
                                        video.favorite = true
                                        context.insert(video)
                                    }
                                    save()
                                } label: {
                                    Label(favorite == nil ? "Favorite" : "Unfavorite",
                                          systemImage: favorite == nil ? "heart" : "heart.fill")
                                }
                                Menu {
                                    if playlists.isEmpty { Text("Create a playlist in Library first.") }
                                    ForEach(playlists) { playlist in
                                        let added = playlist.videoIDs.contains(track.id)
                                        Button(playlist.name, systemImage: added ? "checkmark" : "plus") {
                                            guard !playlist.videoIDs.contains(track.id) else { return }
                                            playlist.videoIDs.append(track.id)
                                            save()
                                        }
                                        .disabled(added)
                                    }
                                } label: {
                                    Label("Add to playlist", systemImage: "text.badge.plus")
                                }
                            }
                            .buttonStyle(.bordered)

                            Link("Open in YouTube", destination: track.youtubeURL)
                                .font(.callout)
                        }
                        .padding(.horizontal, 20)
                        .padding(.top, 4)
                        .padding(.bottom, 20)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
            }
            .background(Color(red: 0.97, green: 0.96, blue: 0.94))
            .navigationTitle("Now Playing")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .onChange(of: phase) { _, newValue in
                resetPlayerControls()
                startPlaying = false
                playerRevision = UUID()
                if newValue == .active { playerError = nil }
            }
            .alert("Could not save changes", isPresented: $saveFailed) { Button("OK", role: .cancel) {} }
        }
        .presentationDragIndicator(.visible)
        .interactiveDismissDisabled()
    }

    private var transport: some View {
        HStack(spacing: 24) {
            Button("Previous", systemImage: "backward.end.fill") {
                if position > 0 { select(order[position - 1]) }
            }
            .labelStyle(.iconOnly)
            .frame(width: 44, height: 44)
            .disabled(position == 0)

            Button {
                command = YouTubePlayer.Command(play: !playing && !buffering)
            } label: {
                Image(systemName: playing || buffering ? "pause.fill" : "play.fill")
                    .font(.system(size: 25, weight: .semibold))
                    .foregroundStyle(.white)
                    .frame(width: 64, height: 64)
                    .background(.black, in: Circle())
            }
            .accessibilityLabel(playing || buffering ? "Pause" : "Play")
            .disabled(!playerReady || playerError != nil || phase != .active)
            .opacity(playerReady && playerError == nil ? 1 : 0.45)

            Button("Next", systemImage: "forward.end.fill") {
                if let nextIndex { select(nextIndex) }
            }
            .labelStyle(.iconOnly)
            .frame(width: 44, height: 44)
            .disabled(nextIndex == nil || queue.tracks.count == 1)
        }
        .buttonStyle(.borderless)
        .font(.title3)
        .frame(maxWidth: .infinity)
    }

    private var queueOptions: some View {
        HStack {
            Button {
                toggleShuffle()
            } label: {
                Image(systemName: "shuffle")
                    .frame(width: 44, height: 44)
                    .background(shuffledOrder == nil ? Color.clear : Color.black.opacity(0.09), in: Circle())
            }
            .accessibilityLabel("Shuffle")
            .accessibilityValue(shuffledOrder == nil ? "Off" : "On")
            .disabled(queue.tracks.count < 2)

            Spacer()
            Menu {
                ForEach(order, id: \.self) { trackIndex in
                    Button(queue.tracks[trackIndex].title,
                           systemImage: trackIndex == index ? "checkmark" : "play.rectangle") {
                        if index != trackIndex { select(trackIndex) }
                    }
                }
            } label: {
                Label("\(position + 1) / \(queue.tracks.count)", systemImage: "list.bullet")
                    .font(.subheadline.monospacedDigit())
                    .padding(.horizontal, 12)
                    .frame(minHeight: 44)
            }
            .accessibilityLabel("Queue, track \(position + 1) of \(queue.tracks.count)")
            Spacer()

            Menu {
                Picker("Repeat", selection: $repeatMode) {
                    ForEach(RepeatMode.allCases, id: \.self) { mode in
                        Text(mode.rawValue).tag(mode)
                    }
                }
            } label: {
                Image(systemName: repeatMode == .one ? "repeat.1" : "repeat")
                    .frame(width: 44, height: 44)
                    .background(repeatMode == .off ? Color.clear : Color.black.opacity(0.09), in: Circle())
            }
            .accessibilityLabel("Repeat")
            .accessibilityValue(repeatMode.rawValue)
        }
        .buttonStyle(.borderless)
    }

    private func toggleShuffle() {
        if shuffledOrder != nil {
            shuffledOrder = nil
        } else {
            shuffledOrder = [index] + queue.tracks.indices.filter { $0 != index }.shuffled()
        }
    }

    private func handlePlayerState(_ state: Int, revision: UUID) {
        guard revision == playerRevision, phase == .active else { return }
        playing = state == 1
        buffering = state == 3
        if state == 0 {
            if repeatMode == .one {
                select(index)
            } else if let nextIndex {
                select(nextIndex)
            }
        }
    }

    private func handlePlayerError(_ code: Int, revision: UUID) {
        guard revision == playerRevision, phase == .active else { return }
        playing = false
        buffering = false
        playerError = code
    }

    private func select(_ trackIndex: Int) {
        guard phase == .active, queue.tracks.indices.contains(trackIndex) else { return }
        resetPlayerControls()
        playerError = nil
        startPlaying = true
        index = trackIndex
        playerRevision = UUID()
    }

    private func resetPlayerControls() {
        playerReady = false
        playing = false
        buffering = false
        command = nil
    }

    private func save() {
        do { try context.save() }
        catch {
            context.rollback()
            saveFailed = true
        }
    }
}
