import EXUpdates
import ExpoModulesCore
import Foundation
import Security

/// Where the app takes its updates over the air from: the server it is paired with (`/app-updates/manifest` there),
/// with the device's key, so only a paired phone gets them and each phone gets them from its own server. Set before
/// `expo-updates` starts, through its native override (`AppController.overrideConfiguration`), which keeps its crash
/// rollback; the JavaScript override of the address would turn that off. Not paired: the build's placeholder address
/// stays, no update is found, and the bundle the app shipped with runs.
enum UpdateSource {
  /// The address in use this launch, or nil when the app is not paired.
  static var manifestURL: String?

  /// The paired server as the app saved it (`src/saved.ts`, through expo-secure-store): `{origin, deviceId, key}`.
  static func pairedServer() -> (origin: String, key: String)? {
    let account = Data("omp-app.server".utf8)
    // expo-secure-store keeps an item made without authentication under `app:no-auth`; older ones under `app`.
    for service in ["app:no-auth", "app"] {
      let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: service,
        kSecAttrGeneric as String: account,
        kSecAttrAccount as String: account,
        kSecMatchLimit as String: kSecMatchLimitOne,
        kSecReturnData as String: kCFBooleanTrue as Any,
      ]
      var item: CFTypeRef?
      guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
        let data = item as? Data,
        let saved = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
        let origin = saved["origin"] as? String,
        let key = saved["key"] as? String,
        origin.hasPrefix("https://") || origin.hasPrefix("http://")
      else { continue }
      return (origin.hasSuffix("/") ? String(origin.dropLast()) : origin, key)
    }
    return nil
  }
}

public class UpdateSourceAppDelegateSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    willFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    guard let server = UpdateSource.pairedServer() else { return true }
    let url = "\(server.origin)/app-updates/manifest"
    AppController.overrideConfiguration(configuration: [
      "EXUpdatesURL": url,
      "EXUpdatesRequestHeaders": ["omp-device-key": server.key],
    ])
    UpdateSource.manifestURL = url
    return true
  }
}

public class UpdateSourceModule: Module {
  public func definition() -> ModuleDefinition {
    Name("UpdateSource")

    /// The update address this launch uses (the paired server's), or null when the app is not paired.
    Function("manifestURL") { () -> String? in
      UpdateSource.manifestURL
    }
  }
}
