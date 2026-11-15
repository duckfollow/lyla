import SwiftUI
import SwiftData
import GoogleSignIn

@main
struct LYLAMusicApp: App {
    var body: some Scene {
        WindowGroup {
            RootView()
                .preferredColorScheme(.light)
                .tint(.black)
                .onOpenURL { url in _ = GIDSignIn.sharedInstance.handle(url) }
        }
        .modelContainer(for: [SavedVideo.self, Playlist.self])
    }
}

private let paper = Color(red: 0.97, green: 0.96, blue: 0.94)

struct RootView: View {
    private enum Tab { case home, search, library }
    @State private var tab = Tab.home
    @State private var queue: PlaybackQueue?

    var body: some View {
        TabView(selection: $tab) {
            NavigationStack {
                ScrollView {
                    VStack(alignment: .leading, spacing: 26) {
                        Mascot()
                            .frame(height: 210)
                            .frame(maxWidth: .infinity)
                            .background(.white.opacity(0.65), in: .rect(cornerRadius: 24))
                            .accessibilityHidden(true)
                        Text("LYLA\nMusic")
                            .font(.system(size: 64, weight: .regular, design: .serif))
                            .tracking(-3)
                            .accessibilityAddTraits(.isHeader)
                        Button { tab = .search } label: {
                            Label("Search YouTube", systemImage: "magnifyingglass")
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .buttonStyle(.borderedProminent)
                        .controlSize(.large)
                    }
                    .padding(24)
                }
                .background(paper)
            }
            .tag(Tab.home)
            .tabItem { Label("Home", systemImage: "house") }

            NavigationStack {
                SearchScreen { queue = $0 }
            }
            .tag(Tab.search)
            .tabItem { Label("Search", systemImage: "magnifyingglass") }

            NavigationStack {
                LibraryScreen { queue = $0 }
            }
            .tag(Tab.library)
            .tabItem { Label("Library", systemImage: "books.vertical") }
        }
        .sheet(item: $queue) { NowPlaying(queue: $0) }
    }
}

private struct Mascot: View {
    var body: some View {
        Canvas { context, size in
            let scale = min(size.width / 200, size.height / 190)
            var drawing = context
            drawing.translateBy(x: (size.width - 200 * scale) / 2, y: (size.height - 190 * scale) / 2)
            drawing.scaleBy(x: scale, y: scale)
            let lines = Path { p in
                p.move(to: CGPoint(x: 49, y: 104))
                p.addQuadCurve(to: CGPoint(x: 149, y: 103), control: CGPoint(x: 93, y: -31))
                p.move(to: CGPoint(x: 57, y: 100))
                p.addQuadCurve(to: CGPoint(x: 142, y: 100), control: CGPoint(x: 96, y: 12))
                p.move(to: CGPoint(x: 57, y: 109))
                p.addQuadCurve(to: CGPoint(x: 144, y: 110), control: CGPoint(x: 100, y: 207))
                p.move(to: CGPoint(x: 87, y: 117))
                p.addQuadCurve(to: CGPoint(x: 111, y: 115), control: CGPoint(x: 101, y: 133))
                p.addRoundedRect(in: CGRect(x: 40, y: 91, width: 15, height: 34), cornerSize: CGSize(width: 6, height: 6))
                p.addRoundedRect(in: CGRect(x: 145, y: 89, width: 15, height: 34), cornerSize: CGSize(width: 6, height: 6))
                p.move(to: CGPoint(x: 176, y: 52))
                p.addLine(to: CGPoint(x: 176, y: 74))
                p.move(to: CGPoint(x: 166, y: 63))
                p.addLine(to: CGPoint(x: 186, y: 61))
                p.move(to: CGPoint(x: 25, y: 123))
                p.addLine(to: CGPoint(x: 18, y: 113))
            }
            drawing.stroke(lines, with: .color(.black), style: StrokeStyle(lineWidth: 2.8, lineCap: .round))
            for x in [78.0, 115.0] {
                drawing.fill(Path(ellipseIn: CGRect(x: x, y: 94, width: 5, height: 8)), with: .color(.black))
            }
        }
    }
}
