import ExpoModulesCore
import UIKit

/// A diagnostic for a scroll bar that showed in the middle of the screen (2026-12-02): the vertical scroll indicators
/// shown now (alpha above zero) that are not at the screen's right edge, each with its scroll view's frame, content
/// size and offset, and the class names and React Native ids of the views around it.
public class ScrollProbeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ScrollProbe")

    AsyncFunction("strayIndicators") { () -> [[String: Any]] in
      var found: [[String: Any]] = []
      for scene in UIApplication.shared.connectedScenes {
        guard let windows = (scene as? UIWindowScene)?.windows else { continue }
        for window in windows where !window.isHidden {
          ScrollProbeModule.walk(window, in: window, into: &found)
        }
      }
      return found
    }.runOnQueue(.main)
  }

  private static func walk(_ view: UIView, in window: UIWindow, into found: inout [[String: Any]]) {
    if view.isHidden || view.alpha < 0.01 { return }
    if let scroll = view as? UIScrollView {
      for indicator in scroll.subviews where String(describing: type(of: indicator)).contains("ScrollIndicator") {
        let frame = indicator.convert(indicator.bounds, to: window)
        let vertical = frame.height > frame.width
        let edge = window.bounds.width - 16
        if vertical && indicator.alpha > 0.01 && !indicator.isHidden && frame.maxX < edge
          && frame.intersects(window.bounds)
        {
          let own = scroll.convert(scroll.bounds, to: window)
          found.append([
            "bar": [frame.minX, frame.minY, frame.width, frame.height],
            "scroll": [own.minX, own.minY, own.width, own.height],
            "content": [scroll.contentSize.width, scroll.contentSize.height],
            "offset": [scroll.contentOffset.x, scroll.contentOffset.y],
            "window": [window.bounds.width, window.bounds.height],
            "path": path(of: scroll),
          ])
        }
      }
    }
    for child in view.subviews { walk(child, in: window, into: &found) }
  }

  /// The scroll view and up to eight views above it: class name, and React Native's nativeID or test id when set.
  private static func path(of view: UIView) -> [String] {
    var names: [String] = []
    var at: UIView? = view
    while let current = at, names.count < 9 {
      var name = String(describing: type(of: current))
      if let id = current.accessibilityIdentifier, !id.isEmpty { name += "#\(id)" }
      if let label = current.accessibilityLabel, !label.isEmpty { name += "[\(label.prefix(24))]" }
      names.append(name)
      at = current.superview
    }
    return names
  }
}
