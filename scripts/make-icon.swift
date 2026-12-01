import AppKit
let size = 1024
let image = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
let context = NSGraphicsContext(bitmapImageRep: image)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = context
NSColor(calibratedRed: 0.91, green: 0.93, blue: 0.87, alpha: 1).setFill()
NSBezierPath(roundedRect: NSRect(x: 32, y: 32, width: 960, height: 960), xRadius: 215, yRadius: 215).fill()
NSColor(calibratedRed: 0.19, green: 0.37, blue: 0.30, alpha: 1).setFill()
NSBezierPath(ovalIn: NSRect(x: 206, y: 206, width: 612, height: 612)).fill()
NSColor(calibratedRed: 0.91, green: 0.93, blue: 0.87, alpha: 1).setStroke()
for i in 0..<6 {
    let angle = CGFloat(i) * .pi / 3
    let path = NSBezierPath()
    path.lineWidth = 20
    path.lineCapStyle = .round
    path.move(to: NSPoint(x: 512 + 273 * cos(angle), y: 512 + 273 * sin(angle)))
    let inner = angle + .pi / 2.7
    path.line(to: NSPoint(x: 512 + 126 * cos(inner), y: 512 + 126 * sin(inner)))
    let end = inner + .pi / 3
    path.line(to: NSPoint(x: 512 + 126 * cos(end), y: 512 + 126 * sin(end)))
    path.stroke()
}
NSGraphicsContext.restoreGraphicsState()
let output = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "src-tauri/icons/icon.png"
try image.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: output))
