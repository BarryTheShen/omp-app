import Foundation
import UIKit
import Capacitor

/// Files the page makes (a download, an image or PDF opened "in a new tab"): the app's web view has no tabs or downloads,
/// and hands a `blob:` link to iOS, which cannot open it. So the page gives the bytes here, and the share sheet offers
/// Save to Files, AirDrop and the apps that open them.
extension OmpVaultPlugin {
    /// `{ name, base64 }` → `{ shared }` once the sheet closes.
    @objc func shareFile(_ call: CAPPluginCall) {
        guard let name = call.getString("name"), let base64 = call.getString("base64"),
              let data = Data(base64Encoded: base64) else {
            call.reject("A name and the file's bytes are needed")
            return
        }
        let safe = name.replacingOccurrences(of: "/", with: "_").trimmingCharacters(in: .whitespaces)
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let file = folder.appendingPathComponent(safe.isEmpty ? "file" : safe)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try data.write(to: file, options: .atomic)
        } catch {
            call.reject("The file could not be written: \(error.localizedDescription)")
            return
        }
        DispatchQueue.main.async { [weak self] in
            guard let presenter = self?.bridge?.viewController else {
                try? FileManager.default.removeItem(at: folder)
                call.reject("The app has no window to share from")
                return
            }
            let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
            // An iPad shows the sheet as a popover, which needs a place.
            sheet.popoverPresentationController?.sourceView = presenter.view
            sheet.popoverPresentationController?.sourceRect = CGRect(
                x: presenter.view.bounds.midX, y: presenter.view.bounds.midY, width: 0, height: 0)
            sheet.popoverPresentationController?.permittedArrowDirections = []
            sheet.completionWithItemsHandler = { _, completed, _, _ in
                try? FileManager.default.removeItem(at: folder)
                call.resolve(["shared": completed])
            }
            presenter.present(sheet, animated: true)
        }
    }
}
