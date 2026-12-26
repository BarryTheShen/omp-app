// Reads the QR code in a picture with Apple's own reader, as a camera would: swift read-qr.swift <picture>
import CoreImage
import Foundation

let picture = CIImage(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))!
let reader = CIDetector(
  ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])!
for case let code as CIQRCodeFeature in reader.features(in: picture) {
  print(code.messageString ?? "")
}
