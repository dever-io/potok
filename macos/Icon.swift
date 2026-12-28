import AppKit

// Render the same vector mark used by the board at each Finder scale.
let directory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
guard let mark = NSImage(contentsOfFile: "public/potok.svg") else {
    fatalError("Missing Flockwork logo")
}
for size in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let pixels = size * scale
        let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels,
            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        NSGraphicsContext.saveGraphicsState()
        let context = NSGraphicsContext(bitmapImageRep: bitmap)!
        NSGraphicsContext.current = context
        let multiplier = CGFloat(pixels) / 1024
        context.cgContext.scaleBy(x: multiplier, y: multiplier)
        let tile = NSBezierPath(roundedRect: NSRect(x: 100, y: 100, width: 824, height: 824),
                                xRadius: 184, yRadius: 184)
        context.cgContext.setShadow(offset: CGSize(width: 0, height: -12), blur: 22,
                                    color: NSColor.black.withAlphaComponent(0.22).cgColor)
        NSColor.white.setFill()
        tile.fill()
        context.cgContext.setShadow(offset: .zero, blur: 0, color: nil)
        mark.draw(in: NSRect(x: 232, y: 212, width: 600, height: 600))
        NSGraphicsContext.restoreGraphicsState()
        let suffix = scale == 2 ? "@2x" : ""
        let path = directory.appendingPathComponent("icon_\(size)x\(size)\(suffix).png")
        try bitmap.representation(using: .png, properties: [:])!.write(to: path)
    }
}
