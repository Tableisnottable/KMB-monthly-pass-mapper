import CoreLocation
import SwiftUI
import UserNotifications
import WebKit

@main
struct TransitCompassApp: App {
    var body: some Scene {
        WindowGroup {
            NavigationWebView()
        }
    }
}

struct NavigationWebView: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> NavigationController { NavigationController() }
    func updateUIViewController(_ controller: NavigationController, context: Context) {}
}

final class NavigationController: UIViewController, WKNavigationDelegate, CLLocationManagerDelegate, UNUserNotificationCenterDelegate {
    private static let host = "kmb-monthly-pass-mapper.tableisnottable.workers.dev"
    private let locations = CLLocationManager()
    private let notifications = UNUserNotificationCenter.current()
    private var web: WKWebView!
    private var session: NavigationSession?
    private var status = "stopped"
    private var remindedRide: Int?
    private var permissionRequest: String?

    override func viewDidLoad() {
        super.viewDidLoad()
        locations.delegate = self
        locations.desiredAccuracy = kCLLocationAccuracyBest
        locations.activityType = .otherNavigation
        locations.pausesLocationUpdatesAutomatically = false
        locations.showsBackgroundLocationIndicator = true
        notifications.delegate = self

        let configuration = WKWebViewConfiguration()
        let content = configuration.userContentController
        content.add(MessageHandler(owner: self), name: "transitCompassNavigation")
        content.addUserScript(WKUserScript(source: """
            if (location.origin === 'https://\(Self.host)') {
              window.TransitCompassNavigation = {
                onmessage: null,
                postMessage: message => window.webkit.messageHandlers.transitCompassNavigation.postMessage(message)
              };
            }
            """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web = WKWebView(frame: .zero, configuration: configuration)
        web.navigationDelegate = self
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            web.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: view.trailingAnchor)
        ])
        if let url = URL(string: "https://\(Self.host)/") { web.load(URLRequest(url: url)) }
        NotificationCenter.default.addObserver(self, selector: #selector(didBecomeActive),
                                               name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    @objc private func didBecomeActive() { publish() }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .sound])
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard action.targetFrame?.isMainFrame != false, let url = action.request.url else {
            decisionHandler(.allow)
            return
        }
        if url.scheme == "https", url.host == Self.host, url.port == nil || url.port == 443,
           action.targetFrame != nil {
            decisionHandler(.allow)
        } else {
            decisionHandler(.cancel)
            if url.scheme == "https", action.navigationType == .linkActivated { UIApplication.shared.open(url) }
        }
    }

    private struct Command: Decodable {
        let action: String
        let id: String?
        let index: Int?
        let expected: Int?
        let session: NavigationSession?
    }

    private func receive(_ message: WKScriptMessage) {
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, origin.host == Self.host, origin.protocol == "https",
              origin.port == 0 || origin.port == 443, let body = message.body as? String,
              let command = try? JSONDecoder().decode(Command.self, from: Data(body.utf8)) else { return }
        switch command.action {
        case "start":
            guard let requested = command.session, requested.valid else { return }
            resetLocation()
            session = requested
            remindedRide = nil
            status = "starting"
            publish()
            handleAuthorization()
        case "sync":
            publish()
        case "move":
            guard var current = session, command.id == current.id,
                  status == "starting" || status == "running",
                  let next = command.index, let expected = command.expected else { return }
            guard current.move(to: next, expected: expected) else { publish(); return }
            session = current
            if current.arrived { finish("arrived") } else { publish() }
        case "stop":
            if let session, command.id == session.id { finish("stopped") }
        default:
            break
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        if status == "starting" || status == "running" { handleAuthorization() }
    }

    private func handleAuthorization() {
        switch locations.authorizationStatus {
        case .notDetermined:
            locations.requestWhenInUseAuthorization()
        case .authorizedWhenInUse, .authorizedAlways:
            guard status == "starting", let session else { return }
            guard locations.accuracyAuthorization == .fullAccuracy else { finish("unavailable"); return }
            guard UIApplication.shared.applicationState != .background else { finish("unavailable"); return }
            locations.allowsBackgroundLocationUpdates = true
            locations.startUpdatingLocation()
            status = "running"
            publish()
            if permissionRequest != session.id {
                permissionRequest = session.id
                notifications.requestAuthorization(options: [.alert, .sound]) { _, _ in }
            }
        case .restricted, .denied:
            finish("denied")
        @unknown default:
            finish("unavailable")
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations fixes: [CLLocation]) {
        guard status == "running" else { return }
        for fix in fixes {
            guard var current = session else { return }
            let rideIndex = current.index
            let ride = current.step
            let result = current.update(fix, now: Date())
            session = current
            if result.nearAlighting && remindedRide != rideIndex {
                remindedRide = rideIndex
                notify(title: current.english ? "Prepare to alight" : "準備落車", body: ride.title, id: current.id + "-alight")
            } else if result.advanced && UIApplication.shared.applicationState == .background {
                notify(title: "Transit Compass · GO", body: current.step.title, id: current.id)
            }
            if current.arrived {
                finish("arrived")
                return
            }
        }
        if UIApplication.shared.applicationState != .background { publish() }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        if (error as? CLError)?.code == .denied { finish("denied") }
    }

    private func notify(title: String, body: String, id: String) {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        notifications.add(UNNotificationRequest(identifier: id, content: content, trigger: nil))
    }

    private func resetLocation() {
        locations.stopUpdatingLocation()
        locations.allowsBackgroundLocationUpdates = false
        if let id = session?.id {
            let identifiers = [id, id + "-alight"]
            notifications.removePendingNotificationRequests(withIdentifiers: identifiers)
            notifications.removeDeliveredNotifications(withIdentifiers: identifiers)
        }
    }

    private func finish(_ next: String) {
        if next == "arrived" {
            locations.stopUpdatingLocation()
            locations.allowsBackgroundLocationUpdates = false
        } else {
            resetLocation()
        }
        status = next
        publish()
        if next == "stopped" { session = nil }
    }

    private func publish() {
        guard let session else { return }
        var update: [String: Any] = ["id": session.id, "index": session.index, "status": status]
        if let fix = session.fix {
            update["position"] = ["timestamp": fix.timestamp.timeIntervalSince1970 * 1000, "coords": [
                "latitude": fix.coordinate.latitude, "longitude": fix.coordinate.longitude,
                "accuracy": fix.horizontalAccuracy, "speed": fix.speed >= 0 ? fix.speed as Any : NSNull(),
                "altitude": NSNull(), "altitudeAccuracy": NSNull(), "heading": NSNull()
            ]]
        }
        guard let data = try? JSONSerialization.data(withJSONObject: update),
              let json = String(data: data, encoding: .utf8) else { return }
        web.callAsyncJavaScript("""
            if (location.origin === origin) {
              window.TransitCompassNavigation?.onmessage?.({ data });
            }
            """, arguments: ["data": json, "origin": "https://\(Self.host)"], in: nil, in: .page, completionHandler: nil)
    }

    private final class MessageHandler: NSObject, WKScriptMessageHandler {
        weak var owner: NavigationController?
        init(owner: NavigationController) { self.owner = owner }
        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            owner?.receive(message)
        }
    }
}
