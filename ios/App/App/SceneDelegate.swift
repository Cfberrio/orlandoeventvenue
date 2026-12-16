import UIKit
import WebKit
import Capacitor

// OEV Ops shell. Copied from DR's SceneDelegate (proven in the App Store) and
// renamed for OEV: window.OEVNative, the `oevReady` message, OEV brand blue.

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = SafeAreaBridgeViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}

/// Publishes the bottom safe-area inset (home indicator) to the page as the CSS variable
/// `--safe-area-inset-bottom`. This WKWebView reports `env(safe-area-inset-*)` as 0; the top is
/// handled by `ios.contentInset: "always"` (capacitor.config.ts), so only the bottom is published
/// and nothing is inset twice. The value lives in a <style> rule, not an attribute on <html>.
class SafeAreaBridgeViewController: CAPBridgeViewController {
    private var publishedBottom: Int?
    private var publishedTop: Int?
    private var pageColorObservation: NSKeyValueObservation?
    private var launchCover: UIView?
    private var scrollTopRequest = 0

    /// OEV blue #0284C7 (--primary, BRAND.accent in the email layout), the launch screen background.
    private static let brandBlue = UIColor(red: 2 / 255, green: 132 / 255, blue: 199 / 255, alpha: 1)

    /// "development" or "production": the `aps-environment` this build was signed with.
    ///
    /// Builds installed from Xcode embed a provisioning profile whose entitlements say
    /// "development" (sandbox APNs). TestFlight and App Store builds carry no
    /// embedded.mobileprovision and always use production APNs. Read at runtime instead of
    /// keyed off DEBUG, so a Release build run from Xcode is still filed as development.
    static func apnsEnvironment() -> String {
        #if targetEnvironment(simulator)
        return "development"
        #else
        guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
              let data = try? Data(contentsOf: url) else {
            return "production"
        }
        // The profile is a CMS envelope around an XML plist; cut the plist out.
        guard let text = String(data: data, encoding: .isoLatin1),
              let start = text.range(of: "<?xml"),
              let end = text.range(of: "</plist>", range: start.lowerBound..<text.endIndex),
              let plistData = String(text[start.lowerBound..<end.upperBound]).data(using: .isoLatin1),
              let plist = try? PropertyListSerialization.propertyList(from: plistData, format: nil)
                as? [String: Any],
              let entitlements = plist["Entitlements"] as? [String: Any],
              let env = entitlements["aps-environment"] as? String else {
            // A profile is present (not an App Store build) but unreadable: development
            // signing is by far the likely case.
            return "development"
        }
        return env == "production" ? "production" : "development"
        #endif
    }

    /// Runs before the first page load (the web view exists, nothing is loaded yet).
    ///
    /// Launch screen -> first screen without a flash: a copy of the launch screen covers the web
    /// view until the page reports that a real route has rendered (`oevReady`, posted by
    /// src/components/mobile/NativeRouteGuard.tsx), then fades. Behind it the page starts blue
    /// (<style id="oev-boot-canvas">), never white or dark-mode black.
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        guard let webView = webView else { return }
        apply(Self.brandBlue, to: webView)
        let boot = """
            (function(){var s=document.createElement("style");s.id="oev-boot-canvas";\
            s.textContent="html,body{background-color:#0284c7}";\
            (document.head||document.documentElement).appendChild(s);})();
            """
        let contentController = webView.configuration.userContentController
        contentController.addUserScript(
            WKUserScript(source: boot, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        // Which APNs endpoint this build's push tokens belong to (src/lib/mobile/native-shell.ts).
        let native = "window.OEVNative=Object.freeze({apnsEnvironment:\"\(Self.apnsEnvironment())\"});"
        contentController.addUserScript(
            WKUserScript(source: native, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        contentController.add(ReadyMessageProxy(self), name: "oevReady")
        contentController.add(ReadyMessageProxy(self), name: "oevScrollTop")
        pageColorObservation = webView.observe(\.underPageBackgroundColor, options: [.new]) {
            [weak self] webView, _ in
            self?.apply(webView.underPageBackgroundColor, to: webView)
        }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        let cover = UIImageView(image: UIImage(named: "Splash"))
        cover.contentMode = .scaleAspectFill
        cover.backgroundColor = Self.brandBlue
        cover.frame = view.bounds
        cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(cover)
        launchCover = cover
        // Never leave the app behind the cover if the page fails to report in.
        DispatchQueue.main.asyncAfter(deadline: .now() + 6) { [weak self] in self?.revealPage() }
    }

    fileprivate func revealPage() {
        guard let cover = launchCover else { return }
        launchCover = nil
        // The boot canvas only exists to avoid a white flash; the page's own colors take over.
        webView?.evaluateJavaScript("var b=document.getElementById('oev-boot-canvas');if(b)b.remove();")
        UIView.animate(withDuration: 0.3, delay: 0, options: [.curveEaseOut]) {
            cover.alpha = 0
        } completion: { _ in
            cover.removeFromSuperview()
        }
    }

    /// The page's top, below the status bar. Page scripts cannot scroll into the inset.
    /// Repeated while the new screen loads: WebKit puts the offset back to 0 when the page's
    /// height changes. Stops as soon as the person scrolls.
    fileprivate func scrollToTop() {
        scrollTopRequest += 1
        let request = scrollTopRequest
        for delay in [0, 0.1, 0.3, 0.7, 1.5] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
                guard let self, request == self.scrollTopRequest,
                      let scrollView = self.webView?.scrollView else { return }
                if scrollView.isTracking || scrollView.isDragging || scrollView.isDecelerating {
                    self.scrollTopRequest += 1
                    return
                }
                let top = -scrollView.adjustedContentInset.top
                // Later passes only undo the drift to 0, never a scroll made by the page.
                guard delay == 0 || (scrollView.contentOffset.y > top && scrollView.contentOffset.y <= 0) else { return }
                scrollView.setContentOffset(CGPoint(x: 0, y: top), animated: false)
            }
        }
    }

    private func apply(_ color: UIColor, to webView: WKWebView) {
        webView.backgroundColor = color
        webView.scrollView.backgroundColor = color
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        guard let webView = webView else { return }
        let bottom = Int(view.safeAreaInsets.bottom.rounded())
        let top = Int(view.safeAreaInsets.top.rounded())
        guard bottom != publishedBottom || top != publishedTop else { return }
        publishedBottom = bottom
        publishedTop = top
        let js = """
            (function(){var s=document.getElementById("oev-safe-area");\
            if(!s){s=document.createElement("style");s.id="oev-safe-area";\
            (document.head||document.documentElement).appendChild(s);}\
            s.textContent=":root{--safe-area-inset-bottom:\(bottom)px;\
            --oev-native-inset-top:\(top)px;--oev-native-inset-bottom:\(bottom)px}";})();
            """
        // Every later page load (reloads, direct loads); the newest script runs last and wins.
        webView.configuration.userContentController.addUserScript(
            WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        // The page already on screen.
        webView.evaluateJavaScript(js)
    }
}

/// Receives the page's `oevReady` and `oevScrollTop` messages without the content controller
/// retaining the view controller (it holds its message handlers strongly).
private final class ReadyMessageProxy: NSObject, WKScriptMessageHandler {
    private weak var target: SafeAreaBridgeViewController?

    init(_ target: SafeAreaBridgeViewController) {
        self.target = target
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "oevScrollTop" {
            target?.scrollToTop()
        } else {
            target?.revealPage()
        }
    }
}
