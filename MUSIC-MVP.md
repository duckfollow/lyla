# LYLA Music MVP implementation prompt

Build a personal-use SwiftUI app for iPhone on iOS 17 or later. Add an independent LYLA Music Xcode project alongside the existing LYLA Assistant. Use a warm off-white canvas, black ink, simple type, and an original hand-drawn mascot placeholder. Keep the YouTube player in its original colors and use the monochrome style on the surrounding interface.

## Experience

- **Home** provides a route to Search.
- **Search** shows embeddable music videos through the signed-in YouTube Data API.
- **Library** stores favorites and named, ordered playlists in SwiftData. Create and delete playlists, add and remove videos, and reopen saved videos. Persist and display video IDs.
- **Now Playing** shows the official YouTube embed full width at the top. Offer Vinyl and Cassette artwork underneath and remember the selected artwork.
OAuth-authorized requests require no API key or backend.

**YouTube playlists** uses Google Sign-In with the read-only YouTube scope. Read the user's playlists and their videos through YouTube Data API v3. Open individual videos in the same Now Playing player.

Use WKWebView with an identifying referrer, a viewport of at least 200 × 200 CSS pixels, visible YouTube controls, and a user gesture to start the first video. Queue transitions may start when the player is visible. Discard the player when Now Playing closes or the app stops being active. Keep the original YouTube watch link available for blocked or unavailable embeds. Exclude audio extraction, hidden video, background playback, and downloads.

## Acceptance checks

1. Build and launch the **LYLA Music** scheme. Open each of the three tabs.
2. Sign in from Library and search for a song in LYLA. Verify that results or an actionable error appear.
3. Open a search result and start and pause it from YouTube’s controls. Confirm that the video stays visible and playback continues when switching between Vinyl and Cassette.
4. Favorite a video, create a playlist, and add the video. Relaunch and confirm persistence, then remove the entries and delete the playlist.
5. During playback, close Now Playing or switch out of the app. Confirm playback stops and does not automatically resume when returning.
6. Open the external YouTube link and verify that an unavailable embed leaves a usable path to the watch page.

7. Configure the iOS OAuth client, sign in as a test user, and open a playlist and an individual video. Verify that sign-out clears the YouTube playlist list.

8. With a connected Google account, search in LYLA and open a result. Confirm that it opens a queue and that the first video waits for a Play tap.
9. Start playback and try Next, Shuffle, and each Repeat mode. Confirm automatic transitions occur only with the visible player and that returning from the background requires Play again.
