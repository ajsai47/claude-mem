// Renders the logomark onto a 1024×1024 macOS-style rounded tile.
// Usage: swift make-icon.swift <logo image> <out.png>
import AppKit

let args = CommandLine.arguments
guard args.count == 3, let logo = NSImage(contentsOfFile: args[1]) else {
    FileHandle.standardError.write("usage: make-icon.swift <logo> <out.png>\n".data(using: .utf8)!)
    exit(1)
}
let size = 1024
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8,
                           samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                           colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)

// Apple's icon grid: an 824pt tile centred in 1024, corner radius ~185.
let tile = NSRect(x: 100, y: 100, width: 824, height: 824)
let path = NSBezierPath(roundedRect: tile, xRadius: 185, yRadius: 185)
NSGradient(starting: NSColor(srgbRed: 0x14/255, green: 0x16/255, blue: 0x1E/255, alpha: 1),
           ending: NSColor(srgbRed: 0x03/255, green: 0x04/255, blue: 0x05/255, alpha: 1))!
    .draw(in: path, angle: -90)
NSColor(white: 1, alpha: 0.08).setStroke()
path.lineWidth = 4
path.stroke()

// Logo, aspect-fit into the middle 60% of the tile.
let box = tile.insetBy(dx: 165, dy: 165)
let s = min(box.width / logo.size.width, box.height / logo.size.height)
let w = logo.size.width * s, h = logo.size.height * s
logo.draw(in: NSRect(x: box.midX - w / 2, y: box.midY - h / 2, width: w, height: h))

NSGraphicsContext.restoreGraphicsState()
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: args[2]))
