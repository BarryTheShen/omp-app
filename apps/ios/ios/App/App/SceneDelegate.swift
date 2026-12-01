import UIKit
import Capacitor
import WebKit

/**
 * Capacitor's view controller with the page drawn at the screen's own rate (#156). WebKit holds a web view's page at
 * about 60 frames a second even on a 120 Hz ProMotion screen (WebKit bug 294338); only its private preference
 * `_preferPageRenderingUpdatesNear60FPSEnabled` lets the page follow the screen, which a sideloaded app may set. Info.plist's
 * `CADisableMinimumFrameDurationOnPhone` lets the app run above 60 Hz at all. A WebKit without the preference is left as
 * it is.
 */
class OmpBridgeViewController: CAPBridgeViewController {
    override func webViewConfiguration(for instanceConfiguration: InstanceConfiguration) -> WKWebViewConfiguration {
        let configuration = super.webViewConfiguration(for: instanceConfiguration)
        let setter = NSSelectorFromString("_setPreferPageRenderingUpdatesNear60FPSEnabled:")
        if configuration.preferences.responds(to: setter) {
            configuration.preferences.setValue(false, forKey: "preferPageRenderingUpdatesNear60FPSEnabled")
        }
        return configuration
    }
}

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = OmpBridgeViewController()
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
