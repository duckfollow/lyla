import SwiftUI
import WebKit

struct YouTubePlayer: UIViewRepresentable {
    struct Command {
        let id = UUID()
        let play: Bool
    }

    let id: String
    let playWhenVisible: Bool
    let command: Command?
    let onReady: () -> Void
    let onState: (Int) -> Void
    let onError: (Int) -> Void

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.allowsPictureInPictureMediaPlayback = false
        config.allowsAirPlayForMediaPlayback = false
        config.userContentController.add(context.coordinator, name: "player")
        let view = WKWebView(frame: .zero, configuration: config)
        view.scrollView.isScrollEnabled = false
        view.navigationDelegate = context.coordinator
        view.uiDelegate = context.coordinator
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        let coordinator = context.coordinator
        coordinator.onReady = onReady
        coordinator.onState = onState
        coordinator.onError = onError
        if coordinator.id == id {
            if let command, command.id != coordinator.commandID {
                coordinator.commandID = command.id
                let action = command.play ? "lylaPlay()" : "lylaPause()"
                view.evaluateJavaScript(action, completionHandler: nil)
            }
            return
        }
        coordinator.id = id
        guard YouTube.isVideoID(id),
              let bundleID = Bundle.main.bundleIdentifier,
              let origin = URL(string: "https://\(bundleID.lowercased())") else { return }
        view.loadHTMLString("""
        <!doctype html><html><head>
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <meta name="referrer" content="strict-origin-when-cross-origin">
        <style>html,body,iframe{margin:0;width:100%;height:100%;border:0;background:#111;display:block}</style>
        </head><body>
        <iframe id="video" title="YouTube video"
          src="https://www.youtube.com/embed/\(id)?enablejsapi=1&amp;playsinline=1&amp;origin=\(origin.absoluteString)"
          allow="autoplay; encrypted-media; fullscreen" allowfullscreen></iframe>
        <script>
        var lylaPlayer = null;
        var playObserver = null;
        function lylaPlay() {
          if (!lylaPlayer) return;
          playObserver?.disconnect();
          playObserver = new IntersectionObserver(([entry]) => {
            if (entry.intersectionRatio <= 0.5 || document.visibilityState !== 'visible') return;
            playObserver.disconnect();
            lylaPlayer.playVideo();
          }, {threshold: [0.51]});
          playObserver.observe(lylaPlayer.getIframe());
        }
        function lylaPause() {
          playObserver?.disconnect();
          lylaPlayer?.pauseVideo();
        }
        function onYouTubeIframeAPIReady() {
          new YT.Player('video', {events: {
            onReady: e => {
              lylaPlayer = e.target;
              window.webkit.messageHandlers.player.postMessage({ready:1});
              if (\(playWhenVisible)) lylaPlay();
            },
            onStateChange: e => window.webkit.messageHandlers.player.postMessage({state:e.data}),
            onError: e => window.webkit.messageHandlers.player.postMessage({error:e.data})
          }});
        }
        </script>
        <script src="https://www.youtube.com/iframe_api"></script>
        </body></html>
        """, baseURL: origin)
    }

    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        coordinator.onReady = nil
        coordinator.onState = nil
        coordinator.onError = nil
        view.configuration.userContentController.removeScriptMessageHandler(forName: "player")
        view.stopLoading()
        view.loadHTMLString("", baseURL: nil)
    }

    final class Coordinator: NSObject, WKScriptMessageHandler, WKUIDelegate, WKNavigationDelegate {
        var id: String?
        var commandID: UUID?
        var onReady: (() -> Void)?
        var onState: ((Int) -> Void)?
        var onError: ((Int) -> Void)?

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.frameInfo.isMainFrame, let event = message.body as? [String: Int] else { return }
            if event["ready"] == 1 { onReady?() }
            if let state = event["state"] { onState?(state) }
            if let error = event["error"] { onError?(error) }
        }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            if action.navigationType == .linkActivated, let url = action.request.url,
               url.scheme == "https" || url.scheme == "http" {
                UIApplication.shared.open(url)
                decisionHandler(.cancel)
            } else {
                decisionHandler(.allow)
            }
        }

        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                     for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = action.request.url, url.scheme == "https" || url.scheme == "http" {
                UIApplication.shared.open(url)
            }
            return nil
        }
    }
}

enum PlayerStyle: String, CaseIterable {
    case vinyl = "Vinyl"
    case cassette = "Cassette"
}

struct PlayerArt: View {
    var style: PlayerStyle
    var playing: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        TimelineView(.animation(paused: !playing || reduceMotion)) { time in
            let angle = playing && !reduceMotion ? time.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 3) * 120 : 0
            Group {
                switch style {
                case .vinyl:
                    ZStack {
                        Circle().fill(.black)
                        ForEach([0.88, 0.77, 0.66, 0.55], id: \.self) { scale in
                            Circle().stroke(.white.opacity(0.3), lineWidth: 1).scaleEffect(scale)
                        }
                        Circle().fill(.white).scaleEffect(0.36)
                        Image(systemName: "sparkle").foregroundStyle(.black).offset(x: 5, y: -5)
                        Circle().fill(.black).frame(width: 4, height: 4)
                    }
                    .frame(width: 112, height: 112)
                    .rotationEffect(.degrees(angle))
                case .cassette:
                    ZStack(alignment: .bottom) {
                        RoundedRectangle(cornerRadius: 10).strokeBorder(.black, lineWidth: 2)
                        RoundedRectangle(cornerRadius: 5)
                            .fill(.black).frame(width: 74, height: 13).padding(.bottom, 8)
                        HStack(spacing: 30) {
                            ForEach(0..<2) { _ in
                                Image(systemName: "gearshape.fill").font(.title2)
                                    .rotationEffect(.degrees(angle))
                            }
                        }
                        .frame(width: 121, height: 42)
                        .background(.white, in: .rect(cornerRadius: 7))
                        .overlay { RoundedRectangle(cornerRadius: 7).stroke(.black, lineWidth: 1) }
                        .padding(.bottom, 29)
                    }
                    .frame(width: 155, height: 93)
                }
            }
            .frame(height: 117)
        }
        .accessibilityHidden(true)
    }
}
