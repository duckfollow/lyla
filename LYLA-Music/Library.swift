import Foundation
import SwiftData

struct Track: Identifiable, Hashable {
    let id: String
    let title: String
    let channel: String

    var youtubeURL: URL {
        var url = URLComponents(string: "https://www.youtube.com/watch")!
        url.queryItems = [URLQueryItem(name: "v", value: id)]
        return url.url!
    }

}

struct PlaybackQueue: Identifiable {
    let id = UUID()
    let tracks: [Track]
    let start: Int

    init?(tracks: [Track], start: Int = 0) {
        guard tracks.indices.contains(start) else { return nil }
        self.tracks = tracks
        self.start = start
    }
}

@Model
final class SavedVideo {
    @Attribute(.unique) var videoID: String
    var favorite = false

    init(videoID: String) { self.videoID = videoID }
}

@Model
final class Playlist {
    var name: String
    var created = Date()
    var videoIDs: [String] = []

    init(name: String) { self.name = name }
}
