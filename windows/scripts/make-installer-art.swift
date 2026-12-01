// Gera as imagens do instalador NSIS (assistente) no tema do app, sem abrir janela:
//   build/installerSidebar.bmp e build/uninstallerSidebar.bmp (164x314, 24 bits)
//   build/installerHeader.bmp (150x57, 24 bits)
// Uso: swift scripts/make-installer-art.swift <icon.png> <pasta de saída>
// Fundo #170D11, detalhe #F2B65A, texto #F4ECE2, "IPTV" em serifa.
import CoreGraphics
import CoreText
import Foundation
import ImageIO

let args = CommandLine.arguments
guard args.count == 3 else {
  FileHandle.standardError.write("uso: make-installer-art.swift <icon.png> <saída>\n".data(using: .utf8)!)
  exit(2)
}
let iconURL = URL(fileURLWithPath: args[1])
let outDir = URL(fileURLWithPath: args[2])

func rgb(_ hex: UInt32, _ a: CGFloat = 1) -> CGColor {
  CGColor(
    srgbRed: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
    blue: CGFloat(hex & 0xFF) / 255, alpha: a)
}
let bg = rgb(0x170D11)
let bgLight = rgb(0x2A1820)
let accent = rgb(0xF2B65A)
let text = rgb(0xF4ECE2)
let muted = rgb(0xA8969A)

guard let src = CGImageSourceCreateWithURL(iconURL as CFURL, nil),
  let icon = CGImageSourceCreateImageAtIndex(src, 0, nil)
else {
  FileHandle.standardError.write("não abriu o ícone\n".data(using: .utf8)!)
  exit(1)
}

func context(_ w: Int, _ h: Int) -> CGContext {
  CGContext(
    data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
    space: CGColorSpace(name: CGColorSpace.sRGB)!,
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
}

func font(_ names: [String], _ size: CGFloat) -> CTFont {
  for n in names {
    let f = CTFontCreateWithName(n as CFString, size, nil)
    if (CTFontCopyPostScriptName(f) as String) == n { return f }
  }
  return CTFontCreateWithName(names.last! as CFString, size, nil)
}

/// Texto centrado em x (ou à esquerda se `left` for dado), com a linha de base em y.
func draw(_ ctx: CGContext, _ s: String, _ f: CTFont, _ color: CGColor, y: CGFloat, centerX: CGFloat? = nil, left: CGFloat? = nil, kern: CGFloat = 0) {
  let attrs: [NSAttributedString.Key: Any] = [
    NSAttributedString.Key(kCTFontAttributeName as String): f,
    NSAttributedString.Key(kCTForegroundColorAttributeName as String): color,
    NSAttributedString.Key(kCTKernAttributeName as String): kern,
  ]
  let line = CTLineCreateWithAttributedString(NSAttributedString(string: s, attributes: attrs))
  let width = CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
  ctx.textPosition = CGPoint(x: left ?? ((centerX ?? 0) - width / 2), y: y)
  CTLineDraw(line, ctx)
}

/// Ícone dentro de um quadrado (mantém a proporção).
func drawIcon(_ ctx: CGContext, in r: CGRect) {
  let iw = CGFloat(icon.width), ih = CGFloat(icon.height)
  let k = min(r.width / iw, r.height / ih)
  let w = iw * k, h = ih * k
  ctx.interpolationQuality = .high
  ctx.draw(icon, in: CGRect(x: r.midX - w / 2, y: r.midY - h / 2, width: w, height: h))
}

/// BMP 24 bits (BGR, linhas de baixo para cima, alinhadas em 4 bytes), sem alfa: o NSIS exige.
func writeBMP(_ ctx: CGContext, to url: URL) throws {
  let w = ctx.width, h = ctx.height
  let src = ctx.data!.bindMemory(to: UInt8.self, capacity: w * h * 4)
  let rowSize = (w * 3 + 3) & ~3
  let dataSize = rowSize * h
  var out = Data(capacity: 54 + dataSize)
  func u16(_ v: Int) { out.append(contentsOf: [UInt8(v & 0xFF), UInt8((v >> 8) & 0xFF)]) }
  func u32(_ v: Int) { for i in 0..<4 { out.append(UInt8((v >> (8 * i)) & 0xFF)) } }
  out.append(contentsOf: [0x42, 0x4D]); u32(54 + dataSize); u32(0); u32(54)
  u32(40); u32(w); u32(h); u16(1); u16(24); u32(0); u32(dataSize); u32(2835); u32(2835); u32(0); u32(0)
  // O CGContext guarda a primeira linha em cima; o BMP começa pela de baixo.
  for row in (0..<h).reversed() {
    var bytes = [UInt8](repeating: 0, count: rowSize)
    for x in 0..<w {
      let p = (row * w + x) * 4
      bytes[x * 3] = src[p + 2]
      bytes[x * 3 + 1] = src[p + 1]
      bytes[x * 3 + 2] = src[p]
    }
    out.append(contentsOf: bytes)
  }
  try out.write(to: url)
}

let serif = ["Georgia-Bold", "TimesNewRomanPS-BoldMT", "Times-Bold"]
let sans = ["HelveticaNeue", "Helvetica"]

func sidebar(subtitle: String) -> CGContext {
  let w = 164, h = 314
  let ctx = context(w, h)
  // Fundo veludo: gradiente vertical sutil (mais claro em cima).
  let grad = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB), colors: [bgLight, bg] as CFArray, locations: [0, 0.75])!
  ctx.drawLinearGradient(grad, start: CGPoint(x: 0, y: CGFloat(h)), end: CGPoint(x: 0, y: 0), options: [])
  // Brilho âmbar atrás do ícone.
  let glow = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB), colors: [rgb(0xF2B65A, 0.22), rgb(0xF2B65A, 0)] as CFArray, locations: [0, 1])!
  ctx.drawRadialGradient(glow, startCenter: CGPoint(x: 82, y: 214), startRadius: 0, endCenter: CGPoint(x: 82, y: 214), endRadius: 78, options: [])
  drawIcon(ctx, in: CGRect(x: 42, y: 176, width: 80, height: 80))
  draw(ctx, "M.E.U", font(serif, 34), text, y: 128, centerX: 82, kern: 2)
  // Fio âmbar.
  ctx.setFillColor(accent)
  ctx.fill(CGRect(x: 62, y: 114, width: 40, height: 2))
  draw(ctx, subtitle, font(sans, 10.5), muted, y: 94, centerX: 82)
  draw(ctx, "filmes · séries · TV ao vivo", font(sans, 9.5), muted, y: 30, centerX: 82)
  // Barra âmbar na borda direita (onde a tela branca começa).
  ctx.fill(CGRect(x: w - 3, y: 0, width: 3, height: h))
  return ctx
}

func header() -> CGContext {
  let w = 150, h = 57
  let ctx = context(w, h)
  ctx.setFillColor(bg)
  ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
  drawIcon(ctx, in: CGRect(x: 14, y: 10, width: 37, height: 37))
  draw(ctx, "M.E.U", font(serif, 24), text, y: 20, left: 60, kern: 1.5)
  ctx.setFillColor(accent)
  ctx.fill(CGRect(x: 0, y: 0, width: w, height: 3))
  return ctx
}

do {
  try FileManager.default.createDirectory(at: outDir, withIntermediateDirectories: true)
  try writeBMP(sidebar(subtitle: "Bem-vindo ao instalador"), to: outDir.appendingPathComponent("installerSidebar.bmp"))
  try writeBMP(sidebar(subtitle: "Desinstalar o M.E.U"), to: outDir.appendingPathComponent("uninstallerSidebar.bmp"))
  try writeBMP(header(), to: outDir.appendingPathComponent("installerHeader.bmp"))
  print("Imagens do instalador em \(outDir.path).")
} catch {
  FileHandle.standardError.write("\(error)\n".data(using: .utf8)!)
  exit(1)
}
