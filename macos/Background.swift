import AppKit

// Finder uses points for icon positions, including on Retina displays.
let output = URL(fileURLWithPath: CommandLine.arguments[1])
let width = 704, height = 432
func rgb(_ n: Int, alpha: CGFloat = 1) -> NSColor {
    NSColor(srgbRed: CGFloat(n >> 16) / 255, green: CGFloat(n >> 8 & 255) / 255,
            blue: CGFloat(n & 255) / 255, alpha: alpha)
}

for scale in 1...2 {
    let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: width * scale,
        pixelsHigh: height * scale, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true,
        isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    let size = NSSize(width: width, height: height)
    let context = NSGraphicsContext(bitmapImageRep: bitmap)!
    NSGraphicsContext.current = context
    context.cgContext.scaleBy(x: CGFloat(scale), y: CGFloat(scale))
    NSGradient(colors: [rgb(0xebe4ff),rgb(0xfaf8ff),rgb(0xe9e3ff)])!
        .draw(in: NSRect(origin: .zero, size: size), angle: 62)
    for right in [false, true] {
        context.saveGraphicsState()
        if right {
            context.cgContext.translateBy(x: 704, y: 0)
            context.cgContext.scaleBy(x: -1, y: 1)
        }
        for i in 0...105 {
            let t = CGFloat(i) / 105
            let wave = NSBezierPath()
            wave.move(to: NSPoint(x: -10, y: (right ? 292 : 250) - 242*t))
            wave.curve(to: NSPoint(x: 450, y: -70 - t*40),
                       controlPoint1: NSPoint(x: 70 + 75*t, y: 100 - 120*t),
                       controlPoint2: NSPoint(x: 12 + 160*t, y: 18 + 123*t))
            wave.lineWidth = 1.2
            rgb(right ? 0xb47ae8 : 0x7f6ce4, alpha: 0.22 - t*0.14).setStroke()
            wave.stroke()
        }
        context.restoreGraphicsState()
    }
    func label(_ text: String, _ y: CGFloat, _ font: NSFont, _ color: Int) {
        let attr: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: rgb(color)]
        let size = text.size(withAttributes: attr)
        text.draw(at: NSPoint(x: (704-size.width)/2, y: 432-y-size.height/2), withAttributes: attr)
    }
    label("Install Material", 73, .systemFont(ofSize: 36, weight: .semibold), 0x342357)
    label("Drag Material to the Applications folder.", 117, .systemFont(ofSize: 17), 0x594a74)
    let arrow = NSBezierPath()
    arrow.lineCapStyle = .round
    arrow.lineJoinStyle = .round
    arrow.lineWidth = 5
    arrow.move(to: NSPoint(x: 312,y: 191))
    arrow.line(to: NSPoint(x: 392,y: 191))
    arrow.move(to: NSPoint(x: 374,y: 209))
    arrow.line(to: NSPoint(x: 392,y: 191))
    arrow.line(to: NSPoint(x: 374,y: 173))
    rgb(0x7155ba).setStroke()
    arrow.stroke()
    NSGraphicsContext.current = nil
    bitmap.size = size
    let name = scale == 1 ? "background.png" : "background@2x.png"
    try bitmap.representation(using: .png, properties: [:])!.write(to: output.appendingPathComponent(name))
}
