import ExpoModulesCore
import UIKit
import UserNotifications

/// Local notifications for the iPhone app: ones the app makes itself (its background check of the server), which need
/// no push and so no entitlement a free Apple ID lacks. A tap opens the link the notification carries
/// (`ompapp-native://chat/<id>`), which the app's own link handler takes.
public class LocalNotifyModule: Module {
  public func definition() -> ModuleDefinition {
    Name("LocalNotify")

    /// Asks once to show notifications; answers whether they may show.
    AsyncFunction("requestPermission") { (promise: Promise) in
      UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, error in
        if let error {
          promise.reject("E_NOTIFY_PERMISSION", error.localizedDescription)
        } else {
          promise.resolve(granted)
        }
      }
    }

    /// Shows a notification now; a newer one with the same id replaces it.
    AsyncFunction("notify") { (id: String, title: String, body: String, link: String?, promise: Promise) in
      let content = UNMutableNotificationContent()
      content.title = title
      content.body = body
      content.sound = .default
      if let link {
        content.userInfo = ["link": link]
      }
      let request = UNNotificationRequest(identifier: id, content: content, trigger: nil)
      UNUserNotificationCenter.current().add(request) { error in
        if let error {
          promise.reject("E_NOTIFY", error.localizedDescription)
        } else {
          promise.resolve(nil)
        }
      }
    }
  }
}

/// While the app is in front its own banner tells the news, so the system's stays away; a tap opens the link.
final class LocalNotifyDelegate: NSObject, UNUserNotificationCenterDelegate {
  static let shared = LocalNotifyDelegate()

  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    completionHandler([])
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    if let link = response.notification.request.content.userInfo["link"] as? String, let url = URL(string: link) {
      DispatchQueue.main.async {
        UIApplication.shared.open(url)
      }
    }
    completionHandler()
  }
}

/// The delegate is set while the app launches, so a tap that launched it is not lost.
public class LocalNotifyAppDelegateSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    UNUserNotificationCenter.current().delegate = LocalNotifyDelegate.shared
    return true
  }
}
