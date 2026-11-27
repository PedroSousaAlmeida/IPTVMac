#!/usr/bin/env swift

import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

// MARK: - Color Helpers (Cinema Room Palette)

struct RGBA {
    let r: CGFloat
    let g: CGFloat
    let b: CGFloat
    let a: CGFloat

    init(hex: UInt32, alpha: CGFloat = 1.0) {
        self.r = CGFloat((hex >> 16) & 0xFF) / 255.0
        self.g = CGFloat((hex >> 8) & 0xFF) / 255.0
        self.b = CGFloat(hex & 0xFF) / 255.0
        self.a = alpha
    }

    init(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1.0) {
        self.r = r; self.g = g; self.b = b; self.a = a
    }

    var cgColor: CGColor {
        CGColor(colorSpace: sRGB, components: [r, g, b, a])!
    }

    func withAlpha(_ alpha: CGFloat) -> RGBA {
        RGBA(r, g, b, alpha)
    }
}

let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!

// Core App Palette ("Sala de Cinema")
let cVelvet      = RGBA(hex: 0x170D11) // Veludo escuro
let cVelvetDeep  = RGBA(hex: 0x0B0508)
let cWine        = RGBA(hex: 0x6E1527) // Cortina vinho
let cWineDark    = RGBA(hex: 0x3A0A14)
let cWineBright  = RGBA(hex: 0x99233A)
let cTungsten    = RGBA(hex: 0xF2B65A) // Luz tungstênio/âmbar
let cAmberDeep   = RGBA(hex: 0xCE7A28)
let cCream       = RGBA(hex: 0xF4ECE2) // Creme de tela
let cCreamPure   = RGBA(hex: 0xFFFDF8)

// MARK: - Geometry Helpers

/// Apple macOS Big Sur+ continuous-curvature squircle path.
func makeSquirclePath(in rect: CGRect, radius r: CGFloat) -> CGPath {
    let path = CGMutablePath()
    let minX = rect.minX, maxX = rect.maxX
    let minY = rect.minY, maxY = rect.maxY

    let ext = min(r * 1.528665, min(rect.width, rect.height) * 0.5)
    let c1 = r * 1.088493
    let c2 = r * 0.868407
    let c3 = r * 0.631494
    let c4 = r * 0.372824
    let c5 = r * 0.169060
    let c6 = r * 0.074911

    path.move(to: CGPoint(x: minX + ext, y: minY))
    path.addLine(to: CGPoint(x: maxX - ext, y: minY))

    path.addCurve(to: CGPoint(x: maxX - c3, y: minY + c6),
                  control1: CGPoint(x: maxX - c1, y: minY),
                  control2: CGPoint(x: maxX - c2, y: minY))
    path.addCurve(to: CGPoint(x: maxX - c6, y: minY + c3),
                  control1: CGPoint(x: maxX - c4, y: minY + c5),
                  control2: CGPoint(x: maxX - c5, y: minY + c4))
    path.addCurve(to: CGPoint(x: maxX, y: minY + ext),
                  control1: CGPoint(x: maxX, y: minY + c2),
                  control2: CGPoint(x: maxX, y: minY + c1))

    path.addLine(to: CGPoint(x: maxX, y: maxY - ext))

    path.addCurve(to: CGPoint(x: maxX - c6, y: maxY - c3),
                  control1: CGPoint(x: maxX, y: maxY - c1),
                  control2: CGPoint(x: maxX, y: maxY - c2))
    path.addCurve(to: CGPoint(x: maxX - c3, y: maxY - c6),
                  control1: CGPoint(x: maxX - c5, y: maxY - c4),
                  control2: CGPoint(x: maxX - c4, y: maxY - c5))
    path.addCurve(to: CGPoint(x: maxX - ext, y: maxY),
                  control1: CGPoint(x: maxX - c2, y: maxY),
                  control2: CGPoint(x: maxX - c1, y: maxY))

    path.addLine(to: CGPoint(x: minX + ext, y: maxY))

    path.addCurve(to: CGPoint(x: minX + c3, y: maxY - c6),
                  control1: CGPoint(x: minX + c1, y: maxY),
                  control2: CGPoint(x: minX + c2, y: maxY))
    path.addCurve(to: CGPoint(x: minX + c6, y: maxY - c3),
                  control1: CGPoint(x: minX + c4, y: maxY - c5),
                  control2: CGPoint(x: minX + c5, y: maxY - c4))
    path.addCurve(to: CGPoint(x: minX, y: maxY - ext),
                  control1: CGPoint(x: minX, y: maxY - c2),
                  control2: CGPoint(x: minX, y: maxY - c1))

    path.addLine(to: CGPoint(x: minX, y: minY + ext))

    path.addCurve(to: CGPoint(x: minX + c6, y: minY + c3),
                  control1: CGPoint(x: minX, y: minY + c1),
                  control2: CGPoint(x: minX, y: minY + c2))
    path.addCurve(to: CGPoint(x: minX + c3, y: minY + c6),
                  control1: CGPoint(x: minX + c5, y: minY + c4),
                  control2: CGPoint(x: minX + c4, y: minY + c5))
    path.addCurve(to: CGPoint(x: minX + ext, y: minY),
                  control1: CGPoint(x: minX + c2, y: minY),
                  control2: CGPoint(x: minX + c1, y: minY))

    path.closeSubpath()
    return path
}

func makeGradient(_ stops: [(RGBA, CGFloat)]) -> CGGradient {
    let colors = stops.map { $0.0.cgColor } as CFArray
    let locations = stops.map { $0.1 }
    return CGGradient(colorsSpace: sRGB, colors: colors, locations: locations)!
}

func drawRadialGlow(
    in ctx: CGContext,
    center: CGPoint,
    radius: CGFloat,
    stops: [(RGBA, CGFloat)],
    scaleX: CGFloat = 1.0,
    scaleY: CGFloat = 1.0,
    rotation: CGFloat = 0.0,
    blendMode: CGBlendMode = .normal
) {
    ctx.saveGState()
    ctx.setBlendMode(blendMode)
    ctx.translateBy(x: center.x, y: center.y)
    if rotation != 0 { ctx.rotate(by: rotation) }
    ctx.scaleBy(x: scaleX, y: scaleY)
    let grad = makeGradient(stops)
    ctx.drawRadialGradient(
        grad,
        startCenter: .zero,
        startRadius: 0,
        endCenter: .zero,
        endRadius: radius,
        options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
    )
    ctx.restoreGState()
}

/// Draws a directional inner rim highlight on one side of a shape by stroking
/// inside the shape's clip masked by a gradient direction.
func drawDirectionalInnerRim(
    in ctx: CGContext,
    path: CGPath,
    lineWidth: CGFloat,
    gradientStops: [(RGBA, CGFloat)],
    start: CGPoint,
    end: CGPoint
) {
    ctx.saveGState()
    ctx.addPath(path)
    ctx.clip()
    let stroked = path.copy(strokingWithWidth: lineWidth, lineCap: .round, lineJoin: .round, miterLimit: 4)
    ctx.addPath(stroked)
    ctx.clip()
    let grad = makeGradient(gradientStops)
    ctx.drawLinearGradient(grad, start: start, end: end, options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
    ctx.restoreGState()
}

func makeRoundedQuad(bl: CGPoint, br: CGPoint, tr: CGPoint, tl: CGPoint, radius: CGFloat) -> CGPath {
    let p = CGMutablePath()
    let midBottom = CGPoint(x: (bl.x + br.x) * 0.5, y: (bl.y + br.y) * 0.5)
    p.move(to: midBottom)
    p.addArc(tangent1End: br, tangent2End: tr, radius: radius)
    p.addArc(tangent1End: tr, tangent2End: tl, radius: radius)
    p.addArc(tangent1End: tl, tangent2End: bl, radius: radius)
    p.addArc(tangent1End: bl, tangent2End: br, radius: radius)
    p.closeSubpath()
    return p
}

func makePillowedQuad(bl: CGPoint, br: CGPoint, tr: CGPoint, tl: CGPoint, bulge: CGFloat) -> CGPath {
    let p = CGMutablePath()
    let midB = CGPoint(x: (bl.x + br.x) * 0.5, y: (bl.y + br.y) * 0.5 - bulge)
    let midR = CGPoint(x: (br.x + tr.x) * 0.5 + bulge, y: (br.y + tr.y) * 0.5)
    let midT = CGPoint(x: (tr.x + tl.x) * 0.5, y: (tr.y + tl.y) * 0.5 + bulge)
    let midL = CGPoint(x: (tl.x + bl.x) * 0.5 - bulge, y: (tl.y + bl.y) * 0.5)

    let cornerInset: CGFloat = 0.14
    func lerp(_ a: CGPoint, _ b: CGPoint, _ t: CGFloat) -> CGPoint {
        CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t)
    }

    p.move(to: lerp(bl, br, cornerInset))
    p.addQuadCurve(to: lerp(br, bl, cornerInset), control: midB)
    p.addQuadCurve(to: lerp(br, tr, cornerInset), control: br)
    p.addQuadCurve(to: lerp(tr, br, cornerInset), control: midR)
    p.addQuadCurve(to: lerp(tr, tl, cornerInset), control: tr)
    p.addQuadCurve(to: lerp(tl, tr, cornerInset), control: midT)
    p.addQuadCurve(to: lerp(tl, bl, cornerInset), control: tl)
    p.addQuadCurve(to: lerp(bl, tl, cornerInset), control: midL)
    p.addQuadCurve(to: lerp(bl, br, cornerInset), control: bl)
    p.closeSubpath()
    return p
}

// MARK: - Scene Drawing

func drawCinemaBackground(in ctx: CGContext) {
    // 1. Deep velvet cinema room backdrop
    let bgGrad = makeGradient([
        (RGBA(hex: 0x3D1724), 0.0),
        (RGBA(hex: 0x220E16), 0.42),
        (cVelvet, 0.78),
        (cVelvetDeep, 1.0)
    ])
    ctx.drawRadialGradient(
        bgGrad,
        startCenter: CGPoint(x: 640, y: 390),
        startRadius: 20,
        endCenter: CGPoint(x: 500, y: 520),
        endRadius: 650,
        options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
    )

    // 2. Cozy cinema floor / plush carpet (drawn BEFORE curtains so curtains drape onto floor cleanly)
    let floorY: CGFloat = 252
    let floorRect = CGRect(x: 95, y: 95, width: 834, height: floorY - 95)
    ctx.saveGState()
    ctx.clip(to: floorRect)
    let floorGrad = makeGradient([
        (RGBA(hex: 0x2C111C), 0.0),
        (RGBA(hex: 0x1D0B12), 0.48),
        (RGBA(hex: 0x11060A), 1.0)
    ])
    ctx.drawLinearGradient(floorGrad, start: CGPoint(x: 512, y: floorY), end: CGPoint(x: 512, y: 100), options: [])

    // Soft subtle wall-to-floor ambient occlusion transition
    let wallFloorAO = makeGradient([
        (cVelvetDeep.withAlpha(0.50), 0.0),
        (cVelvetDeep.withAlpha(0.0), 1.0)
    ])
    ctx.drawLinearGradient(wallFloorAO, start: CGPoint(x: 512, y: floorY), end: CGPoint(x: 512, y: floorY - 36), options: [])

    // Warm golden tungsten light pool spilled on the floor from TV
    drawRadialGlow(
        in: ctx,
        center: CGPoint(x: 600, y: 214),
        radius: 320,
        stops: [
            (cTungsten.withAlpha(0.42), 0.0),
            (cTungsten.withAlpha(0.20), 0.42),
            (cWine.withAlpha(0.06), 0.76),
            (cVelvet.withAlpha(0.0), 1.0)
        ],
        scaleX: 1.38,
        scaleY: 0.42
    )
    ctx.restoreGState()

    // 3. Left & Right draped velvet theater curtains (#6E1527)
    drawTheaterCurtainLeft(in: ctx)
    drawTheaterCurtainRight(in: ctx)

    // 4. Top velvet theater valance
    ctx.saveGState()
    let valance = CGMutablePath()
    valance.move(to: CGPoint(x: 95, y: 930))
    valance.addLine(to: CGPoint(x: 930, y: 930))
    valance.addLine(to: CGPoint(x: 930, y: 856))
    valance.addCurve(to: CGPoint(x: 512, y: 880),
                     control1: CGPoint(x: 775, y: 830),
                     control2: CGPoint(x: 640, y: 880))
    valance.addCurve(to: CGPoint(x: 95, y: 848),
                     control1: CGPoint(x: 380, y: 880),
                     control2: CGPoint(x: 245, y: 824))
    valance.closeSubpath()

    ctx.setShadow(offset: CGSize(width: 0, height: -14), blur: 24, color: cVelvetDeep.withAlpha(0.8).cgColor)
    ctx.addPath(valance)
    ctx.setFillColor(cWineDark.cgColor)
    ctx.fillPath()
    ctx.restoreGState()

    ctx.saveGState()
    ctx.addPath(valance)
    ctx.clip()
    let valGrad = makeGradient([
        (cWineDark, 0.0),
        (cWine, 0.62),
        (cWineBright, 1.0)
    ])
    ctx.drawLinearGradient(valGrad, start: CGPoint(x: 512, y: 924), end: CGPoint(x: 512, y: 832), options: [])

    // Subtle soft velvet swag highlights on valance
    for sx in [220.0, 390.0, 620.0, 790.0] as [CGFloat] {
        drawRadialGlow(
            in: ctx,
            center: CGPoint(x: sx, y: 865),
            radius: 95,
            stops: [
                (cWineBright.withAlpha(0.28), 0.0),
                (cWine.withAlpha(0.0), 1.0)
            ],
            scaleX: 1.4,
            scaleY: 0.45
        )
    }

    // Subtle thin gold braid trim along valance hem
    ctx.addPath(valance)
    ctx.setStrokeColor(cTungsten.withAlpha(0.26).cgColor)
    ctx.setLineWidth(4)
    ctx.strokePath()
    ctx.restoreGState()
}

func drawTheaterCurtainLeft(in ctx: CGContext) {
    let curtain = CGMutablePath()
    curtain.move(to: CGPoint(x: 95, y: 930))
    curtain.addLine(to: CGPoint(x: 274, y: 930))
    curtain.addCurve(to: CGPoint(x: 184, y: 520),
                     control1: CGPoint(x: 244, y: 760),
                     control2: CGPoint(x: 204, y: 650))
    curtain.addCurve(to: CGPoint(x: 162, y: 246),
                     control1: CGPoint(x: 170, y: 420),
                     control2: CGPoint(x: 164, y: 315))
    curtain.addQuadCurve(to: CGPoint(x: 95, y: 238), control: CGPoint(x: 130, y: 236))
    curtain.closeSubpath()

    // Soft grounded shadow under curtain hem
    drawRadialGlow(
        in: ctx,
        center: CGPoint(x: 132, y: 238),
        radius: 56,
        stops: [
            (cVelvetDeep.withAlpha(0.72), 0.0),
            (cVelvetDeep.withAlpha(0.0), 1.0)
        ],
        scaleX: 1.4,
        scaleY: 0.35
    )

    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 14, height: -4), blur: 28, color: cVelvetDeep.withAlpha(0.8).cgColor)
    ctx.addPath(curtain)
    ctx.setFillColor(cWine.cgColor)
    ctx.fillPath()
    ctx.restoreGState()

    ctx.saveGState()
    ctx.addPath(curtain)
    ctx.clip()

    let curtainBase = makeGradient([
        (cWineDark, 0.0),
        (cWine, 0.54),
        (cWineBright, 0.85),
        (RGBA(hex: 0xCF634A), 1.0)
    ])
    ctx.drawLinearGradient(curtainBase, start: CGPoint(x: 100, y: 600), end: CGPoint(x: 262, y: 560), options: [])

    let pleatXs: [CGFloat] = [132, 174, 214]
    for (idx, px) in pleatXs.enumerated() {
        let p = CGMutablePath()
        p.move(to: CGPoint(x: px + 26, y: 930))
        p.addCurve(to: CGPoint(x: px - 18, y: 230),
                   control1: CGPoint(x: px + 8, y: 700),
                   control2: CGPoint(x: px - 10, y: 460))
        ctx.addPath(p)
        ctx.setLineWidth(26)
        ctx.setLineCap(.round)
        ctx.setStrokeColor((idx % 2 == 0 ? cWineDark : cWineBright).withAlpha(0.32).cgColor)
        ctx.strokePath()
    }

    // Soft bottom shadow fade into floor
    let hemFade = makeGradient([
        (cVelvetDeep.withAlpha(0.65), 0.0),
        (cVelvetDeep.withAlpha(0.0), 1.0)
    ])
    ctx.drawLinearGradient(hemFade, start: CGPoint(x: 140, y: 235), end: CGPoint(x: 140, y: 295), options: [])
    ctx.restoreGState()
}

func drawTheaterCurtainRight(in ctx: CGContext) {
    let curtain = CGMutablePath()
    curtain.move(to: CGPoint(x: 930, y: 930))
    curtain.addLine(to: CGPoint(x: 746, y: 930))
    curtain.addCurve(to: CGPoint(x: 842, y: 540),
                     control1: CGPoint(x: 786, y: 760),
                     control2: CGPoint(x: 822, y: 650))
    curtain.addCurve(to: CGPoint(x: 864, y: 246),
                     control1: CGPoint(x: 856, y: 440),
                     control2: CGPoint(x: 862, y: 320))
    curtain.addQuadCurve(to: CGPoint(x: 930, y: 238), control: CGPoint(x: 896, y: 236))
    curtain.closeSubpath()

    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: -12, height: -4), blur: 24, color: cVelvetDeep.withAlpha(0.75).cgColor)
    ctx.addPath(curtain)
    ctx.setFillColor(cWine.cgColor)
    ctx.fillPath()
    ctx.restoreGState()

    ctx.saveGState()
    ctx.addPath(curtain)
    ctx.clip()
    let grad = makeGradient([
        (RGBA(hex: 0xD46B4C), 0.0),
        (cWineBright, 0.25),
        (cWine, 0.58),
        (cWineDark, 1.0)
    ])
    ctx.drawLinearGradient(grad, start: CGPoint(x: 760, y: 580), end: CGPoint(x: 924, y: 600), options: [])

    for px in [806.0, 848.0, 890.0] as [CGFloat] {
        let p = CGMutablePath()
        p.move(to: CGPoint(x: px - 22, y: 930))
        p.addCurve(to: CGPoint(x: px + 18, y: 230),
                   control1: CGPoint(x: px - 4, y: 700),
                   control2: CGPoint(x: px + 10, y: 460))
        ctx.addPath(p)
        ctx.setLineWidth(24)
        ctx.setStrokeColor(cWineDark.withAlpha(0.32).cgColor)
        ctx.strokePath()
    }

    let hemFade = makeGradient([
        (cVelvetDeep.withAlpha(0.65), 0.0),
        (cVelvetDeep.withAlpha(0.0), 1.0)
    ])
    ctx.drawLinearGradient(hemFade, start: CGPoint(x: 880, y: 235), end: CGPoint(x: 880, y: 295), options: [])
    ctx.restoreGState()
}

func drawTVLightBeam(in ctx: CGContext) {
    // Soft feathered volumetric TV glow — NO hard polygon edges!
    // Wide warm ambient aura radiating from the TV screen toward the robot
    drawRadialGlow(
        in: ctx,
        center: CGPoint(x: 610, y: 385),
        radius: 420,
        stops: [
            (cCreamPure.withAlpha(0.28), 0.0),
            (cTungsten.withAlpha(0.22), 0.28),
            (cTungsten.withAlpha(0.10), 0.58),
            (cWine.withAlpha(0.03), 0.82),
            (cVelvet.withAlpha(0.0), 1.0)
        ],
        scaleX: 1.25,
        scaleY: 0.92,
        rotation: -0.22
    )

    // Directional soft cone glow reaching up-left toward the robot's face
    drawRadialGlow(
        in: ctx,
        center: CGPoint(x: 545, y: 420),
        radius: 270,
        stops: [
            (cCream.withAlpha(0.24), 0.0),
            (cTungsten.withAlpha(0.16), 0.42),
            (cTungsten.withAlpha(0.0), 1.0)
        ],
        scaleX: 1.38,
        scaleY: 0.68,
        rotation: -0.34
    )

    // Delicate floating warm cinema dust motes inside the glow
    let motes: [(CGFloat, CGFloat, CGFloat, CGFloat)] = [
        (566, 456, 4.6, 0.58),
        (534, 396, 3.6, 0.48),
        (572, 344, 4.0, 0.45),
        (524, 502, 3.2, 0.36),
        (492, 444, 3.4, 0.34),
        (556, 526, 2.8, 0.32)
    ]
    for (mx, my, mr, ma) in motes {
        drawRadialGlow(
            in: ctx,
            center: CGPoint(x: mx, y: my),
            radius: mr * 2.6,
            stops: [
                (cCreamPure.withAlpha(ma), 0.0),
                (cTungsten.withAlpha(ma * 0.45), 0.48),
                (cTungsten.withAlpha(0.0), 1.0)
            ]
        )
    }
}

// MARK: - Cute Robot Drawing

func drawRobot(in ctx: CGContext) {
    // Ground contact shadow under robot (shifted slightly left away from TV light)
    drawRadialGlow(
        in: ctx,
        center: CGPoint(x: 368, y: 192),
        radius: 152,
        stops: [
            (cVelvetDeep.withAlpha(0.85), 0.0),
            (cVelvetDeep.withAlpha(0.48), 0.55),
            (cVelvetDeep.withAlpha(0.0), 1.0)
        ],
        scaleX: 1.15,
        scaleY: 0.28
    )

    // 1. Cozy rounded boots/feet tucked neatly forward
    drawRobotFoot(in: ctx, center: CGPoint(x: 316, y: 208), rx: 44, ry: 26, angle: -0.06, isRight: false)
    drawRobotFoot(in: ctx, center: CGPoint(x: 444, y: 202), rx: 46, ry: 26, angle: 0.05, isRight: true)

    // 2. Far (right) arm hugging the right side of the popcorn bucket
    drawRobotArmRight(in: ctx)

    // 3. Chubby rounded torso
    drawRobotTorso(in: ctx)

    // 4. Cinema Popcorn Bucket held warmly in robot's lap!
    drawPopcornBucket(in: ctx)

    // 5. Cute right mitten paw peeking around the right edge of the bucket (hugging it!)
    drawRobotRightHandOnBucket(in: ctx)

    // 6. Near (left) plump curved arm hugging around the popcorn bucket
    drawRobotArmLeft(in: ctx)

    // 7. Neck joint
    ctx.saveGState()
    let neckRect = CGRect(x: 342, y: 404, width: 88, height: 34)
    let neckPath = CGPath(roundedRect: neckRect, cornerWidth: 16, cornerHeight: 16, transform: nil)
    ctx.addPath(neckPath)
    ctx.clip()
    let neckGrad = makeGradient([
        (RGBA(hex: 0x26171F), 0.0),
        (RGBA(hex: 0x523B46), 0.58),
        (RGBA(hex: 0xBD8D6A), 0.90),
        (cTungsten, 1.0)
    ])
    ctx.drawLinearGradient(neckGrad, start: CGPoint(x: 342, y: 420), end: CGPoint(x: 432, y: 420), options: [])
    ctx.restoreGState()

    // 7. Big adorable robot head + antenna + glowing screen face + sparkling eyes!
    drawRobotHead(in: ctx)
}

func drawRobotFoot(in ctx: CGContext, center: CGPoint, rx: CGFloat, ry: CGFloat, angle: CGFloat, isRight: Bool) {
    ctx.saveGState()
    ctx.translateBy(x: center.x, y: center.y)
    ctx.rotate(by: angle)

    // Cozy rounded dome-boot silhouette (flat sole on bottom, plump dome on top)
    let boot = CGMutablePath()
    boot.move(to: CGPoint(x: -rx + 12, y: -ry + 2))
    boot.addLine(to: CGPoint(x: rx - 12, y: -ry + 2))
    boot.addCurve(to: CGPoint(x: rx, y: -2),
                  control1: CGPoint(x: rx, y: -ry + 2),
                  control2: CGPoint(x: rx, y: -ry + 14))
    boot.addCurve(to: CGPoint(x: 0, y: ry),
                  control1: CGPoint(x: rx, y: ry * 0.82),
                  control2: CGPoint(x: rx * 0.52, y: ry))
    boot.addCurve(to: CGPoint(x: -rx, y: -2),
                  control1: CGPoint(x: -rx * 0.52, y: ry),
                  control2: CGPoint(x: -rx, y: ry * 0.82))
    boot.addCurve(to: CGPoint(x: -rx + 12, y: -ry + 2),
                  control1: CGPoint(x: -rx, y: -ry + 14),
                  control2: CGPoint(x: -rx, y: -ry + 2))
    boot.closeSubpath()

    ctx.saveGState()
    ctx.addPath(boot)
    ctx.clip()

    let grad = makeGradient(isRight ? [
        (RGBA(hex: 0x4D3641), 0.0),
        (RGBA(hex: 0x9E878A), 0.38),
        (cCream, 0.78),
        (RGBA(hex: 0xFAD38C), 1.0)
    ] : [
        (RGBA(hex: 0x35222C), 0.0),
        (RGBA(hex: 0x67505A), 0.55),
        (RGBA(hex: 0xA89291), 0.90),
        (cCream.withAlpha(0.88), 1.0)
    ])
    ctx.drawLinearGradient(grad, start: CGPoint(x: -rx, y: -ry * 0.4), end: CGPoint(x: rx, y: ry * 0.6), options: [])

    // Dark cozy sole along the bottom (extends below -ry to avoid any anti-aliased bottom fringe)
    ctx.setFillColor(RGBA(hex: 0x1E0F17).cgColor)
    ctx.fill(CGRect(x: -rx - 4, y: -ry - 4, width: rx * 2 + 8, height: 15))
    ctx.restoreGState()

    ctx.restoreGState()
}

func drawRobotTorso(in ctx: CGContext) {
    ctx.saveGState()
    let body = CGMutablePath()
    body.move(to: CGPoint(x: 382, y: 424))
    body.addCurve(to: CGPoint(x: 492, y: 312),
                  control1: CGPoint(x: 454, y: 424),
                  control2: CGPoint(x: 494, y: 382))
    body.addCurve(to: CGPoint(x: 382, y: 204),
                  control1: CGPoint(x: 490, y: 238),
                  control2: CGPoint(x: 454, y: 204))
    body.addCurve(to: CGPoint(x: 272, y: 312),
                  control1: CGPoint(x: 310, y: 204),
                  control2: CGPoint(x: 272, y: 238))
    body.addCurve(to: CGPoint(x: 382, y: 424),
                  control1: CGPoint(x: 272, y: 382),
                  control2: CGPoint(x: 312, y: 424))
    body.closeSubpath()

    ctx.addPath(body)
    ctx.clip()

    let bodyGrad = makeGradient([
        (RGBA(hex: 0x3A2731), 0.0),
        (RGBA(hex: 0x6A535E), 0.30),
        (RGBA(hex: 0xBA9F9B), 0.62),
        (cCream, 0.86),
        (RGBA(hex: 0xFAD38C), 1.0)
    ])
    ctx.drawLinearGradient(bodyGrad, start: CGPoint(x: 268, y: 335), end: CGPoint(x: 495, y: 300), options: [])

    // Soft head shadow cast on upper chest
    drawRadialGlow(
        in: ctx,
        center: CGPoint(x: 378, y: 426),
        radius: 96,
        stops: [
            (cVelvet.withAlpha(0.58), 0.0),
            (cVelvet.withAlpha(0.0), 1.0)
        ],
        scaleX: 1.25,
        scaleY: 0.56
    )

    // Directional golden rim ONLY on the right TV-facing side!
    drawDirectionalInnerRim(
        in: ctx,
        path: body,
        lineWidth: 9,
        gradientStops: [
            (cTungsten.withAlpha(0.0), 0.0),
            (cTungsten.withAlpha(0.0), 0.55),
            (cTungsten.withAlpha(0.68), 0.88),
            (cCreamPure.withAlpha(0.75), 1.0)
        ],
        start: CGPoint(x: 320, y: 320),
        end: CGPoint(x: 495, y: 310)
    )

    ctx.restoreGState()
}

func drawRobotArmRight(in ctx: CGContext) {
    // Cute rounded far-side arm curving out from right shoulder behind the popcorn bucket
    let armCurve = CGMutablePath()
    armCurve.move(to: CGPoint(x: 458, y: 374))
    armCurve.addCurve(to: CGPoint(x: 496, y: 298),
                      control1: CGPoint(x: 504, y: 362),
                      control2: CGPoint(x: 516, y: 326))
    armCurve.addQuadCurve(to: CGPoint(x: 472, y: 286), control: CGPoint(x: 488, y: 282))

    let armShape = armCurve.copy(strokingWithWidth: 42, lineCap: .round, lineJoin: .round, miterLimit: 4)

    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: -4, height: -6), blur: 10, color: cVelvetDeep.withAlpha(0.45).cgColor)
    ctx.addPath(armShape)
    ctx.setFillColor(cCream.cgColor)
    ctx.fillPath()
    ctx.restoreGState()

    ctx.saveGState()
    ctx.addPath(armShape)
    ctx.clip()
    let grad = makeGradient([
        (RGBA(hex: 0xC6AFA9), 0.0),
        (cCream, 0.45),
        (RGBA(hex: 0xFCE0A6), 0.82),
        (cTungsten, 1.0)
    ])
    ctx.drawLinearGradient(grad, start: CGPoint(x: 450, y: 330), end: CGPoint(x: 528, y: 320), options: [])
    ctx.restoreGState()
}

func drawRobotRightHandOnBucket(in ctx: CGContext) {
    // Cute rounded right mitten paw hugging the right front edge of the popcorn bucket!
    ctx.saveGState()
    let pawCenter = CGPoint(x: 478, y: 288)
    ctx.translateBy(x: pawCenter.x, y: pawCenter.y)
    ctx.rotate(by: -0.18)

    let pawRect = CGRect(x: -24, y: -19, width: 48, height: 38)
    let pawPath = CGPath(roundedRect: pawRect, cornerWidth: 19, cornerHeight: 19, transform: nil)

    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: -5, height: -6), blur: 10, color: cVelvetDeep.withAlpha(0.50).cgColor)
    ctx.addPath(pawPath)
    ctx.setFillColor(cCream.cgColor)
    ctx.fillPath()
    ctx.restoreGState()

    ctx.addPath(pawPath)
    ctx.clip()
    let grad = makeGradient([
        (RGBA(hex: 0xC8B2AB), 0.0),
        (cCream, 0.40),
        (cCreamPure, 0.78),
        (RGBA(hex: 0xFBD68E), 1.0)
    ])
    ctx.drawLinearGradient(grad, start: CGPoint(x: -24, y: -10), end: CGPoint(x: 24, y: 12), options: [])
    ctx.restoreGState()
}

func drawRobotArmLeft(in ctx: CGContext) {
    // Subtle dark shoulder joint recess where arm meets torso
    ctx.saveGState()
    ctx.addEllipse(in: CGRect(x: 266, y: 342, width: 46, height: 50))
    ctx.setFillColor(RGBA(hex: 0x2B1B24, alpha: 0.72).cgColor)
    ctx.fillPath()
    ctx.restoreGState()

    // Smooth, plump, huggable curved noodle arm wrapping around the front-left of the popcorn bucket!
    let armCurve = CGMutablePath()
    armCurve.move(to: CGPoint(x: 290, y: 365))
    armCurve.addCurve(to: CGPoint(x: 378, y: 284),
                      control1: CGPoint(x: 254, y: 320),
                      control2: CGPoint(x: 292, y: 272))

    let armShape = armCurve.copy(strokingWithWidth: 44, lineCap: .round, lineJoin: .round, miterLimit: 4)

    // Soft cast shadow onto bucket & torso
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 4, height: -8), blur: 14, color: cVelvetDeep.withAlpha(0.58).cgColor)
    ctx.addPath(armShape)
    ctx.setFillColor(RGBA(hex: 0x624B55).cgColor)
    ctx.fillPath()
    ctx.restoreGState()

    ctx.saveGState()
    ctx.addPath(armShape)
    ctx.clip()
    let armGrad = makeGradient([
        (RGBA(hex: 0x3D2A34), 0.0),
        (RGBA(hex: 0x7A626D), 0.40),
        (RGBA(hex: 0xCEBBB5), 0.74),
        (cCream, 0.90),
        (RGBA(hex: 0xFBD68E), 1.0)
    ])
    ctx.drawLinearGradient(armGrad, start: CGPoint(x: 255, y: 324), end: CGPoint(x: 404, y: 282), options: [])

    // Subtle warm top-right highlight on the little rounded mitten hand
    drawRadialGlow(
        in: ctx,
        center: CGPoint(x: 382, y: 289),
        radius: 26,
        stops: [
            (cCreamPure.withAlpha(0.70), 0.0),
            (cTungsten.withAlpha(0.25), 0.55),
            (cTungsten.withAlpha(0.0), 1.0)
        ]
    )
    ctx.restoreGState()
}

func drawPopcornKernel(in ctx: CGContext, center: CGPoint, radius: CGFloat, litBias: CGFloat) {
    // Each kernel is a soft 2-3 lobe fluffy cloud rather than a hard dark-outlined ball
    let lobes: [(dx: CGFloat, dy: CGFloat, r: CGFloat)] = [
        (0, 0, radius),
        (-radius * 0.42, -radius * 0.14, radius * 0.72),
        (radius * 0.38, -radius * 0.10, radius * 0.74)
    ]

    for lobe in lobes {
        let lx = center.x + lobe.dx
        let ly = center.y + lobe.dy
        let lr = lobe.r
        ctx.saveGState()
        ctx.addEllipse(in: CGRect(x: lx - lr, y: ly - lr, width: lr * 2, height: lr * 2))
        ctx.clip()

        let core = litBias > 0.5 ? cCreamPure : cCream
        let mid = litBias > 0.5 ? RGBA(hex: 0xFCE09C) : RGBA(hex: 0xECC072)
        let shade = litBias > 0.5 ? RGBA(hex: 0xD28E36) : RGBA(hex: 0xB26E2A)

        let grad = makeGradient([
            (core, 0.0),
            (mid, 0.58),
            (shade, 1.0)
        ])
        ctx.drawRadialGradient(
            grad,
            startCenter: CGPoint(x: lx + lr * 0.30, y: ly + lr * 0.30),
            startRadius: 0,
            endCenter: CGPoint(x: lx - lr * 0.18, y: ly - lr * 0.22),
            endRadius: lr * 1.18,
            options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
        )
        ctx.restoreGState()
    }
}

func drawPopcornBucket(in ctx: CGContext) {
    ctx.saveGState()
    ctx.translateBy(x: 422, y: 286)
    ctx.rotate(by: -0.05)

    // 1. Fluffy Buttered Popcorn Mound overflowing the bucket!
    let kernels: [(x: CGFloat, y: CGFloat, r: CGFloat, lit: CGFloat)] = [
        (-46, 56, 20, 0.2),
        (-16, 74, 24, 0.45),
        (16,  78, 25, 0.9),
        (44,  66, 22, 1.0),
        (-54, 46, 17, 0.2),
        (-28, 56, 21, 0.55),
        (2,   62, 23, 0.85),
        (30,  56, 22, 1.0),
        (54,  48, 18, 1.0),
        (-14, 46, 19, 0.4),
        (16,  45, 20, 0.85)
    ]

    for k in kernels {
        drawPopcornKernel(in: ctx, center: CGPoint(x: k.x, y: k.y), radius: k.r, litBias: k.lit)
    }

    // 2. Tapered Cinema Bucket Body
    let bl = CGPoint(x: -50, y: -66)
    let br = CGPoint(x: 50, y: -66)
    let tr = CGPoint(x: 68, y: 52)
    let tl = CGPoint(x: -68, y: 52)
    let bucketPath = makeRoundedQuad(bl: bl, br: br, tr: tr, tl: tl, radius: 14)

    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: -4, height: -8), blur: 14, color: cVelvetDeep.withAlpha(0.6).cgColor)
    ctx.addPath(bucketPath)
    ctx.setFillColor(cCream.cgColor)
    ctx.fillPath()
    ctx.restoreGState()

    ctx.saveGState()
    ctx.addPath(bucketPath)
    ctx.clip()

    ctx.setFillColor(cCream.cgColor)
    ctx.fill(CGRect(x: -80, y: -80, width: 160, height: 150))

    // Bold alternating wine (#6E1527) and cream (#F4ECE2) cinema stripes
    let stripeFractions: [(CGFloat, CGFloat)] = [
        (-1.05, -0.60),
        (-0.20, 0.20),
        (0.60, 1.05)
    ]
    ctx.setFillColor(cWine.cgColor)
    for (s0, s1) in stripeFractions {
        let sp = CGMutablePath()
        sp.move(to: CGPoint(x: s0 * 52, y: -70))
        sp.addLine(to: CGPoint(x: s1 * 52, y: -70))
        sp.addLine(to: CGPoint(x: s1 * 70, y: 56))
        sp.addLine(to: CGPoint(x: s0 * 70, y: 56))
        sp.closeSubpath()
        ctx.addPath(sp)
        ctx.fillPath()
    }

    // Cylindrical 3D shading overlay
    let cylGrad = makeGradient([
        (cVelvetDeep.withAlpha(0.50), 0.0),
        (cVelvet.withAlpha(0.16), 0.30),
        (RGBA(0, 0, 0, 0.0), 0.56),
        (cTungsten.withAlpha(0.30), 0.88),
        (cCreamPure.withAlpha(0.36), 1.0)
    ])
    ctx.drawLinearGradient(cylGrad, start: CGPoint(x: -70, y: 0), end: CGPoint(x: 70, y: 0), options: [])

    // Subtle rim shadow under top lip
    let topShade = makeGradient([
        (cVelvetDeep.withAlpha(0.32), 0.0),
        (cVelvetDeep.withAlpha(0.0), 1.0)
    ])
    ctx.drawLinearGradient(topShade, start: CGPoint(x: 0, y: 52), end: CGPoint(x: 0, y: 34), options: [])
    ctx.restoreGState()

    // 3. Cute bucket top rim lip
    let rimRect = CGRect(x: -71, y: 44, width: 142, height: 15)
    let rimPath = CGPath(roundedRect: rimRect, cornerWidth: 7.5, cornerHeight: 7.5, transform: nil)
    ctx.saveGState()
    ctx.addPath(rimPath)
    ctx.clip()
    let rimGrad = makeGradient([
        (RGBA(hex: 0x8F7976), 0.0),
        (cCream, 0.52),
        (cCreamPure, 0.84),
        (cTungsten, 1.0)
    ])
    ctx.drawLinearGradient(rimGrad, start: CGPoint(x: -71, y: 51), end: CGPoint(x: 71, y: 51), options: [])
    ctx.restoreGState()

    ctx.restoreGState()
}

func drawRobotHead(in ctx: CGContext) {
    ctx.saveGState()
    let headCenter = CGPoint(x: 374, y: 556)
    ctx.translateBy(x: headCenter.x, y: headCenter.y)
    ctx.rotate(by: -0.055)

    // 1. Antenna on top
    drawRobotAntenna(in: ctx)

    // 2. Cute side retro headphone ear-caps
    // Right ear cap (TV-lit)
    ctx.saveGState()
    let rightEar = CGRect(x: 154, y: -38, width: 32, height: 76)
    let rightEarPath = CGPath(roundedRect: rightEar, cornerWidth: 16, cornerHeight: 16, transform: nil)
    ctx.addPath(rightEarPath)
    ctx.clip()
    let rEarGrad = makeGradient([
        (cWineDark, 0.0),
        (cWineBright, 0.40),
        (cTungsten, 0.88),
        (cCreamPure, 1.0)
    ])
    ctx.drawLinearGradient(rEarGrad, start: CGPoint(x: 154, y: 0), end: CGPoint(x: 186, y: 0), options: [])
    ctx.restoreGState()

    // Left ear cap (with soft metallic collar)
    ctx.saveGState()
    let leftEar = CGRect(x: -188, y: -40, width: 38, height: 80)
    let leftEarPath = CGPath(roundedRect: leftEar, cornerWidth: 18, cornerHeight: 18, transform: nil)
    ctx.setShadow(offset: CGSize(width: -4, height: -6), blur: 12, color: cVelvetDeep.withAlpha(0.55).cgColor)
    ctx.addPath(leftEarPath)
    ctx.setFillColor(cWine.cgColor)
    ctx.fillPath()
    ctx.restoreGState()

    ctx.saveGState()
    ctx.addPath(leftEarPath)
    ctx.clip()
    let lEarGrad = makeGradient([
        (RGBA(hex: 0x320B17), 0.0),
        (cWine, 0.50),
        (cWineBright, 0.85),
        (RGBA(hex: 0xB87A7C), 1.0)
    ])
    ctx.drawLinearGradient(lEarGrad, start: CGPoint(x: -188, y: -32), end: CGPoint(x: -150, y: 36), options: [])
    ctx.restoreGState()

    // 3. Main Big Pillowy Head Shell
    let headRect = CGRect(x: -172, y: -134, width: 344, height: 268)
    let headPath = makeSquirclePath(in: headRect, radius: 106)

    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: -6, height: -14), blur: 24, color: cVelvetDeep.withAlpha(0.68).cgColor)
    ctx.addPath(headPath)
    ctx.setFillColor(RGBA(hex: 0x5A444E).cgColor)
    ctx.fillPath()
    ctx.restoreGState()

    ctx.saveGState()
    ctx.addPath(headPath)
    ctx.clip()

    let shellGrad = makeGradient([
        (cCreamPure, 0.0),
        (cCream, 0.24),
        (RGBA(hex: 0xD6C2BC), 0.48),
        (RGBA(hex: 0x90777F), 0.74),
        (RGBA(hex: 0x4E3742), 0.94),
        (RGBA(hex: 0x3A242F), 1.0)
    ])
    ctx.drawRadialGradient(
        shellGrad,
        startCenter: CGPoint(x: 138, y: -42),
        startRadius: 0,
        endCenter: CGPoint(x: -55, y: 55),
        endRadius: 340,
        options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
    )

    // Warm tungsten bounce glow on right cheek/lower-right of head
    drawRadialGlow(
        in: ctx,
        center: CGPoint(x: 158, y: -48),
        radius: 175,
        stops: [
            (cTungsten.withAlpha(0.72), 0.0),
            (cTungsten.withAlpha(0.26), 0.50),
            (cTungsten.withAlpha(0.0), 1.0)
        ]
    )

    // Soft glossy ceramic highlight on top crown
    drawRadialGlow(
        in: ctx,
        center: CGPoint(x: 22, y: 112),
        radius: 145,
        stops: [
            (cCreamPure.withAlpha(0.38), 0.0),
            (cCream.withAlpha(0.0), 1.0)
        ],
        scaleX: 1.4,
        scaleY: 0.42
    )

    // Subtle wine curtain ambient bounce on far left edge
    drawRadialGlow(
        in: ctx,
        center: CGPoint(x: -168, y: 18),
        radius: 115,
        stops: [
            (cWineBright.withAlpha(0.32), 0.0),
            (cWine.withAlpha(0.0), 1.0)
        ]
    )

    // Directional golden tungsten rim ONLY along the right & bottom-right edge facing the TV!
    drawDirectionalInnerRim(
        in: ctx,
        path: headPath,
        lineWidth: 10,
        gradientStops: [
            (cTungsten.withAlpha(0.0), 0.0),
            (cTungsten.withAlpha(0.0), 0.48),
            (cTungsten.withAlpha(0.65), 0.80),
            (cCreamPure.withAlpha(0.85), 1.0)
        ],
        start: CGPoint(x: -90, y: 70),
        end: CGPoint(x: 174, y: -60)
    )
    ctx.restoreGState()

    // 4. Glossy Dark Curved Face Visor (shifted slightly right for 3/4 gaze)
    let visorRect = CGRect(x: -118, y: -96, width: 266, height: 192)
    let visorPath = makeSquirclePath(in: visorRect, radius: 74)

    // Tactile inset bezel shadow around visor
    ctx.saveGState()
    ctx.addPath(visorPath)
    ctx.setLineWidth(10)
    ctx.setStrokeColor(RGBA(hex: 0x281720, alpha: 0.70).cgColor)
    ctx.strokePath()
    ctx.restoreGState()

    ctx.saveGState()
    ctx.addPath(visorPath)
    ctx.clip()

    let visorGrad = makeGradient([
        (RGBA(hex: 0x2C1621), 0.0),
        (cVelvet, 0.52),
        (cVelvetDeep, 1.0)
    ])
    ctx.drawRadialGradient(
        visorGrad,
        startCenter: CGPoint(x: 82, y: -24),
        startRadius: 0,
        endCenter: CGPoint(x: -20, y: 20),
        endRadius: 230,
        options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
    )

    // Warm TV reflection wash on right side of dark glass visor
    drawRadialGlow(
        in: ctx,
        center: CGPoint(x: 118, y: -26),
        radius: 170,
        stops: [
            (cTungsten.withAlpha(0.24), 0.0),
            (cTungsten.withAlpha(0.08), 0.55),
            (cTungsten.withAlpha(0.0), 1.0)
        ]
    )

    // 5. BIG EXPRESSIVE GLOWING EYES (Reflecting the warm TV!)
    drawCuteGlowingEyes(in: ctx)

    // 6. Cute Warm Rosy-Coral Cheek Blushes
    drawRadialGlow(
        in: ctx,
        center: CGPoint(x: -54, y: -44),
        radius: 30,
        stops: [
            (RGBA(hex: 0xF27756, alpha: 0.56), 0.0),
            (RGBA(hex: 0xE85C4A, alpha: 0.0), 1.0)
        ],
        scaleX: 1.28,
        scaleY: 0.65
    )
    drawRadialGlow(
        in: ctx,
        center: CGPoint(x: 100, y: -42),
        radius: 28,
        stops: [
            (RGBA(hex: 0xF58A5A, alpha: 0.60), 0.0),
            (RGBA(hex: 0xE85C4A, alpha: 0.0), 1.0)
        ],
        scaleX: 1.18,
        scaleY: 0.65
    )

    // 7. Tiny Adorable Glowing Happy Smile
    ctx.saveGState()
    let smile = CGMutablePath()
    smile.move(to: CGPoint(x: 9, y: -37))
    smile.addQuadCurve(to: CGPoint(x: 45, y: -36), control: CGPoint(x: 27, y: -55))
    ctx.setShadow(offset: .zero, blur: 10, color: cTungsten.withAlpha(0.9).cgColor)
    ctx.addPath(smile)
    ctx.setStrokeColor(cCreamPure.cgColor)
    ctx.setLineWidth(7.5)
    ctx.setLineCap(.round)
    ctx.strokePath()
    ctx.restoreGState()

    // 8. Sleek Glossy Curved Glass Reflection Arc at top-left of visor
    ctx.saveGState()
    let gloss = CGMutablePath()
    gloss.move(to: CGPoint(x: -94, y: 24))
    gloss.addCurve(to: CGPoint(x: 18, y: 80),
                   control1: CGPoint(x: -88, y: 66),
                   control2: CGPoint(x: -36, y: 82))
    gloss.addCurve(to: CGPoint(x: -82, y: 12),
                   control1: CGPoint(x: -24, y: 64),
                   control2: CGPoint(x: -72, y: 50))
    gloss.closeSubpath()
    ctx.addPath(gloss)
    ctx.clip()
    let glossGrad = makeGradient([
        (cCreamPure.withAlpha(0.22), 0.0),
        (cCreamPure.withAlpha(0.02), 1.0)
    ])
    ctx.drawLinearGradient(glossGrad, start: CGPoint(x: -60, y: 84), end: CGPoint(x: -40, y: 10), options: [])
    ctx.restoreGState()

    ctx.restoreGState() // end visor clip

    // Subtle directional rim highlight on the visor's TV-facing lower-right bezel
    drawDirectionalInnerRim(
        in: ctx,
        path: visorPath,
        lineWidth: 4,
        gradientStops: [
            (cTungsten.withAlpha(0.0), 0.0),
            (cTungsten.withAlpha(0.0), 0.55),
            (cTungsten.withAlpha(0.55), 1.0)
        ],
        start: CGPoint(x: -60, y: 40),
        end: CGPoint(x: 145, y: -55)
    )

    ctx.restoreGState() // end head transform
}

func drawCuteGlowingEyes(in ctx: CGContext) {
    let eyes: [(cx: CGFloat, cy: CGFloat, rx: CGFloat, ry: CGFloat)] = [
        (cx: -26, cy: 10, rx: 36, ry: 43),
        (cx: 78,  cy: 11, rx: 32, ry: 41)
    ]

    for eye in eyes {
        // 1. Warm outer OLED/screen bloom halo
        drawRadialGlow(
            in: ctx,
            center: CGPoint(x: eye.cx, y: eye.cy),
            radius: eye.ry * 1.9,
            stops: [
                (cTungsten.withAlpha(0.60), 0.0),
                (cTungsten.withAlpha(0.22), 0.46),
                (cTungsten.withAlpha(0.0), 1.0)
            ]
        )

        // 2. Plump expressive happy eye silhouette
        let eyePath = CGMutablePath()
        let x = eye.cx, y = eye.cy, rx = eye.rx, ry = eye.ry
        eyePath.move(to: CGPoint(x: x, y: y + ry))
        eyePath.addCurve(to: CGPoint(x: x + rx, y: y - ry * 0.10),
                         control1: CGPoint(x: x + rx * 0.72, y: y + ry),
                         control2: CGPoint(x: x + rx, y: y + ry * 0.55))
        eyePath.addCurve(to: CGPoint(x: x, y: y - ry * 0.86),
                         control1: CGPoint(x: x + rx, y: y - ry * 0.78),
                         control2: CGPoint(x: x + rx * 0.52, y: y - ry * 0.88))
        eyePath.addCurve(to: CGPoint(x: x - rx, y: y - ry * 0.10),
                         control1: CGPoint(x: x - rx * 0.52, y: y - ry * 0.88),
                         control2: CGPoint(x: x - rx, y: y - ry * 0.78))
        eyePath.addCurve(to: CGPoint(x: x, y: y + ry),
                         control1: CGPoint(x: x - rx, y: y + ry * 0.55),
                         control2: CGPoint(x: x - rx * 0.72, y: y + ry))
        eyePath.closeSubpath()

        ctx.saveGState()
        ctx.addPath(eyePath)
        ctx.clip()

        // Rich golden-amber luminous eye body so the white TV catchlight pops!
        let eyeGrad = makeGradient([
            (RGBA(hex: 0xFFF4D0), 0.0),
            (RGBA(hex: 0xFAD17B), 0.36),
            (cTungsten, 0.70),
            (RGBA(hex: 0xD47B24), 1.0)
        ])
        ctx.drawRadialGradient(
            eyeGrad,
            startCenter: CGPoint(x: x + rx * 0.22, y: y + ry * 0.22),
            startRadius: 0,
            endCenter: CGPoint(x: x - rx * 0.15, y: y - ry * 0.35),
            endRadius: ry * 1.48,
            options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
        )

        // Crisp glowing mini curved-TV-screen catchlight reflected in the eye!
        let clBL = CGPoint(x: x + rx * 0.08, y: y + ry * 0.08)
        let clBR = CGPoint(x: x + rx * 0.62, y: y + ry * 0.04)
        let clTR = CGPoint(x: x + rx * 0.64, y: y + ry * 0.52)
        let clTL = CGPoint(x: x + rx * 0.08, y: y + ry * 0.54)
        let catchlight = makePillowedQuad(bl: clBL, br: clBR, tr: clTR, tl: clTL, bulge: 2.5)
        ctx.addPath(catchlight)
        ctx.setFillColor(RGBA(1, 1, 1, 0.96).cgColor)
        ctx.fillPath()

        // Cute secondary sparkle dot
        let dotR: CGFloat = rx * 0.19
        ctx.addEllipse(in: CGRect(x: x - rx * 0.44, y: y - ry * 0.34, width: dotR * 2, height: dotR * 2))
        ctx.setFillColor(RGBA(1, 1, 1, 0.88).cgColor)
        ctx.fillPath()

        ctx.restoreGState()
    }
}

func drawRobotAntenna(in ctx: CGContext) {
    // Base dome on top of head
    ctx.saveGState()
    let baseRect = CGRect(x: -28, y: 122, width: 56, height: 28)
    let basePath = CGPath(roundedRect: baseRect, cornerWidth: 14, cornerHeight: 14, transform: nil)
    ctx.addPath(basePath)
    ctx.clip()
    let baseGrad = makeGradient([
        (RGBA(hex: 0x4E3742), 0.0),
        (cCream, 0.72),
        (cTungsten, 1.0)
    ])
    ctx.drawLinearGradient(baseGrad, start: CGPoint(x: -28, y: 136), end: CGPoint(x: 28, y: 136), options: [])
    ctx.restoreGState()

    // Springy curved stem leaning gently toward TV
    let tip = CGPoint(x: 24, y: 222)
    ctx.saveGState()
    let stem = CGMutablePath()
    stem.move(to: CGPoint(x: 0, y: 142))
    stem.addQuadCurve(to: tip, control: CGPoint(x: 6, y: 186))
    ctx.addPath(stem)
    ctx.setStrokeColor(RGBA(hex: 0x8F7A82).cgColor)
    ctx.setLineWidth(14)
    ctx.setLineCap(.round)
    ctx.strokePath()

    ctx.addPath(stem)
    ctx.setStrokeColor(cCream.withAlpha(0.75).cgColor)
    ctx.setLineWidth(5)
    ctx.strokePath()
    ctx.restoreGState()

    // Glowing Tungsten Orb at antenna tip! (Fixed: startRadius = 0 + drawsBeforeStartLocation)
    drawRadialGlow(
        in: ctx,
        center: tip,
        radius: 74,
        stops: [
            (cTungsten.withAlpha(0.68), 0.0),
            (cTungsten.withAlpha(0.24), 0.44),
            (cTungsten.withAlpha(0.0), 1.0)
        ]
    )

    let orbR: CGFloat = 26
    ctx.saveGState()
    let orbRect = CGRect(x: tip.x - orbR, y: tip.y - orbR, width: orbR * 2, height: orbR * 2)
    ctx.addEllipse(in: orbRect)
    ctx.clip()
    let orbGrad = makeGradient([
        (cCreamPure, 0.0),
        (RGBA(hex: 0xFFE9AC), 0.34),
        (cTungsten, 0.72),
        (cAmberDeep, 1.0)
    ])
    ctx.drawRadialGradient(
        orbGrad,
        startCenter: CGPoint(x: tip.x + 6, y: tip.y + 6),
        startRadius: 0,
        endCenter: tip,
        endRadius: orbR * 1.12,
        options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
    )

    // Tiny glossy glass specular dot on orb
    ctx.addEllipse(in: CGRect(x: tip.x + 2, y: tip.y + 5, width: 10, height: 8))
    ctx.setFillColor(RGBA(1, 1, 1, 0.85).cgColor)
    ctx.fillPath()
    ctx.restoreGState()
}

// MARK: - Retro CRT TV Drawing (Right Side, 3/4 Perspective Facing Robot)

func drawRetroTV(in ctx: CGContext) {
    // 1. Floor contact shadow under TV
    drawRadialGlow(
        in: ctx,
        center: CGPoint(x: 734, y: 192),
        radius: 158,
        stops: [
            (cVelvetDeep.withAlpha(0.86), 0.0),
            (cVelvetDeep.withAlpha(0.46), 0.55),
            (cVelvetDeep.withAlpha(0.0), 1.0)
        ],
        scaleX: 1.12,
        scaleY: 0.25
    )

    // 2. Cute V-shaped retro rabbit-ear antennas on top of TV
    drawTVAntennas(in: ctx)

    // 3. Splayed mid-century tapered peg legs with brass tips
    drawTVLeg(in: ctx, top: CGPoint(x: 642, y: 252), bottom: CGPoint(x: 626, y: 196))
    drawTVLeg(in: ctx, top: CGPoint(x: 774, y: 238), bottom: CGPoint(x: 786, y: 186))
    drawTVLeg(in: ctx, top: CGPoint(x: 842, y: 266), bottom: CGPoint(x: 856, y: 214))

    // 4. Unified 3D Retro TV Cabinet Silhouette (Clean Top + Side Planes, Zero Seams!)
    let frontBL = CGPoint(x: 594, y: 248)
    let frontBR = CGPoint(x: 794, y: 224)
    let frontTR = CGPoint(x: 804, y: 498)
    let frontTL = CGPoint(x: 598, y: 484)

    let shellPath = CGMutablePath()
    shellPath.move(to: CGPoint(x: 616, y: 486))
    shellPath.addLine(to: CGPoint(x: 706, y: 516))
    shellPath.addQuadCurve(to: CGPoint(x: 866, y: 472), control: CGPoint(x: 836, y: 508))
    shellPath.addCurve(to: CGPoint(x: 874, y: 280),
                       control1: CGPoint(x: 876, y: 430),
                       control2: CGPoint(x: 878, y: 340))
    shellPath.addQuadCurve(to: CGPoint(x: 788, y: 224), control: CGPoint(x: 868, y: 242))
    shellPath.addLine(to: CGPoint(x: 610, y: 250))
    shellPath.closeSubpath()

    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: -8, height: -10), blur: 20, color: cVelvetDeep.withAlpha(0.68).cgColor)
    ctx.addPath(shellPath)
    ctx.setFillColor(cWineDark.cgColor)
    ctx.fillPath()
    ctx.restoreGState()

    // Fill 3D side/top housing cleanly
    ctx.saveGState()
    ctx.addPath(shellPath)
    ctx.clip()

    // Base shaded mahogany-wine right side
    let sideGrad = makeGradient([
        (RGBA(hex: 0x5C1223), 0.0),
        (cWineDark, 0.55),
        (RGBA(hex: 0x20060D), 1.0)
    ])
    ctx.drawLinearGradient(sideGrad, start: CGPoint(x: 790, y: 490), end: CGPoint(x: 878, y: 255), options: [])

    // Distinct warmly-lit Top Roof Plane of cabinet
    let roofPlane = CGMutablePath()
    roofPlane.move(to: CGPoint(x: 598, y: 484))
    roofPlane.addLine(to: CGPoint(x: 706, y: 516))
    roofPlane.addQuadCurve(to: CGPoint(x: 866, y: 472), control: CGPoint(x: 836, y: 508))
    roofPlane.addLine(to: CGPoint(x: 802, y: 492))
    roofPlane.closeSubpath()

    ctx.saveGState()
    ctx.addPath(roofPlane)
    ctx.clip()
    let roofGrad = makeGradient([
        (RGBA(hex: 0xA43347), 0.0),
        (cWine, 0.65),
        (cWineDark, 1.0)
    ])
    ctx.drawLinearGradient(roofGrad, start: CGPoint(x: 660, y: 512), end: CGPoint(x: 860, y: 475), options: [])
    ctx.restoreGState()
    ctx.restoreGState()

    // 5. Front Faceplate (angled 3/4 toward the robot & viewer)
    let frontPath = makeRoundedQuad(bl: frontBL, br: frontBR, tr: frontTR, tl: frontTL, radius: 28)

    ctx.saveGState()
    ctx.addPath(frontPath)
    ctx.clip()
    let frontGrad = makeGradient([
        (RGBA(hex: 0x9F3346), 0.0),
        (cWine, 0.45),
        (RGBA(hex: 0x4E1020), 1.0)
    ])
    ctx.drawLinearGradient(frontGrad, start: CGPoint(x: 600, y: 490), end: CGPoint(x: 805, y: 230), options: [])

    // Warm brass/gold bevel trim around the front faceplate
    ctx.addPath(frontPath)
    ctx.setStrokeColor(cTungsten.withAlpha(0.58).cgColor)
    ctx.setLineWidth(7)
    ctx.strokePath()
    ctx.restoreGState()

    // 6. Recessed Dark Screen Bezel
    let bezBL = CGPoint(x: 608, y: 268)
    let bezBR = CGPoint(x: 744, y: 250)
    let bezTR = CGPoint(x: 750, y: 478)
    let bezTL = CGPoint(x: 610, y: 468)
    let bezelPath = makeRoundedQuad(bl: bezBL, br: bezBR, tr: bezTR, tl: bezTL, radius: 22)

    ctx.saveGState()
    ctx.addPath(bezelPath)
    ctx.setFillColor(cVelvetDeep.cgColor)
    ctx.fillPath()
    ctx.restoreGState()

    // 7. LUMINOUS CURVED CRT SCREEN (Warm Cream -> Tungsten Glow!)
    let scrBL = CGPoint(x: 616, y: 279)
    let scrBR = CGPoint(x: 734, y: 264)
    let scrTR = CGPoint(x: 740, y: 466)
    let scrTL = CGPoint(x: 618, y: 458)
    let screenPath = makePillowedQuad(bl: scrBL, br: scrBR, tr: scrTR, tl: scrTL, bulge: 9)

    // Strong warm outer screen glow bloom
    drawRadialGlow(
        in: ctx,
        center: CGPoint(x: 672, y: 368),
        radius: 185,
        stops: [
            (cCreamPure.withAlpha(0.52), 0.0),
            (cTungsten.withAlpha(0.40), 0.40),
            (cTungsten.withAlpha(0.0), 1.0)
        ]
    )

    ctx.saveGState()
    ctx.addPath(screenPath)
    ctx.clip()

    let scrGrad = makeGradient([
        (cCreamPure, 0.0),
        (cCream, 0.44),
        (RGBA(hex: 0xFAD68C), 0.74),
        (cTungsten, 0.90),
        (cAmberDeep, 1.0)
    ])
    ctx.drawRadialGradient(
        scrGrad,
        startCenter: CGPoint(x: 670, y: 382),
        startRadius: 0,
        endCenter: CGPoint(x: 678, y: 365),
        endRadius: 140,
        options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
    )

    // Subtle dreamy warm movie-glow bokeh inside screen
    drawRadialGlow(
        in: ctx,
        center: CGPoint(x: 696, y: 345),
        radius: 58,
        stops: [
            (RGBA(hex: 0xFFE6A8, alpha: 0.45), 0.0),
            (cTungsten.withAlpha(0.0), 1.0)
        ]
    )

    // Curved glass reflection sheen at upper-left
    let glint = CGMutablePath()
    glint.move(to: CGPoint(x: 625, y: 446))
    glint.addCurve(to: CGPoint(x: 698, y: 454),
                   control1: CGPoint(x: 645, y: 456),
                   control2: CGPoint(x: 674, y: 458))
    glint.addCurve(to: CGPoint(x: 632, y: 384),
                   control1: CGPoint(x: 662, y: 432),
                   control2: CGPoint(x: 640, y: 408))
    glint.closeSubpath()
    ctx.addPath(glint)
    ctx.setFillColor(RGBA(1, 1, 1, 0.58).cgColor)
    ctx.fillPath()

    // Ultra-delicate warm CRT scanlines
    ctx.setStrokeColor(cAmberDeep.withAlpha(0.055).cgColor)
    ctx.setLineWidth(1.8)
    var sy: CGFloat = 266
    while sy < 470 {
        ctx.move(to: CGPoint(x: 610, y: sy))
        ctx.addLine(to: CGPoint(x: 748, y: sy - 9))
        sy += 9
    }
    ctx.strokePath()
    ctx.restoreGState()

    // 8. Retro Brass Rotary Knobs & Speaker Grille (Fixed pinhole bug!)
    let knobs: [CGPoint] = [
        CGPoint(x: 774, y: 432),
        CGPoint(x: 772, y: 382)
    ]
    for (idx, k) in knobs.enumerated() {
        let kr: CGFloat = 14.5
        ctx.saveGState()
        ctx.setShadow(offset: CGSize(width: -2, height: -4), blur: 6, color: cVelvetDeep.withAlpha(0.7).cgColor)
        ctx.addEllipse(in: CGRect(x: k.x - kr, y: k.y - kr, width: kr * 2, height: kr * 2))
        ctx.setFillColor(cTungsten.cgColor)
        ctx.fillPath()
        ctx.restoreGState()

        ctx.saveGState()
        ctx.addEllipse(in: CGRect(x: k.x - kr, y: k.y - kr, width: kr * 2, height: kr * 2))
        ctx.clip()
        let kGrad = makeGradient([
            (cCreamPure, 0.0),
            (cTungsten, 0.55),
            (RGBA(hex: 0x9C551E), 1.0)
        ])
        ctx.drawRadialGradient(
            kGrad,
            startCenter: CGPoint(x: k.x - 4, y: k.y + 4),
            startRadius: 0,
            endCenter: k,
            endRadius: kr * 1.15,
            options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
        )
        ctx.restoreGState()

        // Dial indicator notch
        ctx.saveGState()
        ctx.setStrokeColor(cWineDark.cgColor)
        ctx.setLineWidth(3.5)
        ctx.setLineCap(.round)
        ctx.move(to: k)
        let angle: CGFloat = idx == 0 ? 0.6 : -0.8
        ctx.addLine(to: CGPoint(x: k.x + cos(angle) * 8.5, y: k.y + sin(angle) * 8.5))
        ctx.strokePath()
        ctx.restoreGState()
    }

    // Retro speaker grille slots
    ctx.saveGState()
    ctx.setStrokeColor(cVelvetDeep.withAlpha(0.78).cgColor)
    ctx.setLineWidth(5)
    ctx.setLineCap(.round)
    for i in 0..<4 {
        let gy = 330 - CGFloat(i) * 14
        ctx.move(to: CGPoint(x: 758, y: gy + 2))
        ctx.addLine(to: CGPoint(x: 785, y: gy - 1))
    }
    ctx.strokePath()
    ctx.restoreGState()
}

func drawTVLeg(in ctx: CGContext, top: CGPoint, bottom: CGPoint) {
    // Tapered mid-century peg leg with brass ferrule tip
    ctx.saveGState()
    let dx = bottom.x - top.x
    let dy = bottom.y - top.y
    let len = hypot(dx, dy)
    let nx = -dy / len
    let ny = dx / len

    let topHalfW: CGFloat = 9.5
    let botHalfW: CGFloat = 5.5

    let legPath = CGMutablePath()
    legPath.move(to: CGPoint(x: top.x + nx * topHalfW, y: top.y + ny * topHalfW))
    legPath.addLine(to: CGPoint(x: bottom.x + nx * botHalfW, y: bottom.y + ny * botHalfW))
    legPath.addArc(center: bottom, radius: botHalfW, startAngle: atan2(ny, nx), endAngle: atan2(-ny, -nx), clockwise: true)
    legPath.addLine(to: CGPoint(x: top.x - nx * topHalfW, y: top.y - ny * topHalfW))
    legPath.closeSubpath()

    ctx.addPath(legPath)
    ctx.clip()
    let legGrad = makeGradient([
        (RGBA(hex: 0x350D17), 0.0),
        (RGBA(hex: 0x5B1826), 0.55),
        (cTungsten, 0.72),
        (cCream, 1.0)
    ])
    ctx.drawLinearGradient(legGrad, start: top, end: bottom, options: [])
    ctx.restoreGState()
}

func drawTVAntennas(in ctx: CGContext) {
    let base = CGPoint(x: 742, y: 505)
    let leftTip = CGPoint(x: 682, y: 598)
    let rightTip = CGPoint(x: 822, y: 584)

    ctx.saveGState()
    ctx.setLineCap(.round)

    for tip in [leftTip, rightTip] {
        ctx.move(to: base)
        ctx.addLine(to: tip)
        ctx.setStrokeColor(RGBA(hex: 0xB89A88).cgColor)
        ctx.setLineWidth(8)
        ctx.strokePath()

        ctx.move(to: base)
        ctx.addLine(to: tip)
        ctx.setStrokeColor(cCream.withAlpha(0.75).cgColor)
        ctx.setLineWidth(3)
        ctx.strokePath()

        // Cute golden tip bead
        let r: CGFloat = 9.5
        ctx.saveGState()
        ctx.addEllipse(in: CGRect(x: tip.x - r, y: tip.y - r, width: r * 2, height: r * 2))
        ctx.clip()
        let beadGrad = makeGradient([
            (cCreamPure, 0.0),
            (cTungsten, 0.65),
            (cAmberDeep, 1.0)
        ])
        ctx.drawRadialGradient(
            beadGrad,
            startCenter: CGPoint(x: tip.x - 2, y: tip.y + 2),
            startRadius: 0,
            endCenter: tip,
            endRadius: r * 1.1,
            options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
        )
        ctx.restoreGState()
    }

    // Antenna base dome
    ctx.addEllipse(in: CGRect(x: base.x - 24, y: base.y - 14, width: 48, height: 28))
    ctx.setFillColor(cWine.cgColor)
    ctx.fillPath()
    ctx.restoreGState()
}

// MARK: - Master Icon Composition

func renderMasterIcon(size: Int = 1024) -> CGImage {
    let ctx = CGContext(
        data: nil,
        width: size,
        height: size,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: sRGB,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!

    ctx.setAllowsAntialiasing(true)
    ctx.setShouldAntialias(true)
    ctx.interpolationQuality = .high

    let scale = CGFloat(size) / 1024.0
    ctx.scaleBy(x: scale, y: scale)

    // Standard Apple macOS icon grid: 824x824 squircle centered in 1024x1024
    let squircleRect = CGRect(x: 100, y: 100, width: 824, height: 824)
    let squirclePath = makeSquirclePath(in: squircleRect, radius: 185.4)

    // 1. Soft macOS Drop Shadow underneath the squircle
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -16), blur: 28, color: RGBA(hex: 0x060204, alpha: 0.52).cgColor)
    ctx.addPath(squirclePath)
    ctx.setFillColor(cVelvet.cgColor)
    ctx.fillPath()
    ctx.restoreGState()

    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -4), blur: 10, color: RGBA(hex: 0x060204, alpha: 0.32).cgColor)
    ctx.addPath(squirclePath)
    ctx.setFillColor(cVelvet.cgColor)
    ctx.fillPath()
    ctx.restoreGState()

    // 2. Clipped Interior Scene
    ctx.saveGState()
    ctx.addPath(squirclePath)
    ctx.clip()

    drawCinemaBackground(in: ctx)
    drawTVLightBeam(in: ctx)
    drawRobot(in: ctx)
    drawRetroTV(in: ctx)

    // 3. Atmospheric warm light unification wash from TV screen
    drawRadialGlow(
        in: ctx,
        center: CGPoint(x: 645, y: 375),
        radius: 375,
        stops: [
            (cTungsten.withAlpha(0.18), 0.0),
            (cTungsten.withAlpha(0.06), 0.54),
            (cTungsten.withAlpha(0.0), 1.0)
        ],
        blendMode: .screen
    )

    // 4. Subtle cinema vignette near squircle corners
    let vignette = makeGradient([
        (RGBA(0, 0, 0, 0.0), 0.64),
        (cVelvetDeep.withAlpha(0.34), 1.0)
    ])
    ctx.drawRadialGradient(
        vignette,
        startCenter: CGPoint(x: 512, y: 500),
        startRadius: 200,
        endCenter: CGPoint(x: 512, y: 512),
        endRadius: 590,
        options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
    )

    // 5. Tactile macOS inner glass bevel highlight (crisp on both light and dark Docks!)
    ctx.saveGState()
    ctx.addPath(squirclePath)
    ctx.setLineWidth(5)
    ctx.setStrokeColor(cCream.withAlpha(0.16).cgColor)
    ctx.strokePath()
    ctx.restoreGState()

    ctx.saveGState()
    let topClip = CGRect(x: 100, y: 740, width: 824, height: 184)
    ctx.clip(to: topClip)
    ctx.addPath(squirclePath)
    ctx.setLineWidth(4)
    ctx.setStrokeColor(cCreamPure.withAlpha(0.24).cgColor)
    ctx.strokePath()
    ctx.restoreGState()

    ctx.restoreGState() // end squircle clip

    return ctx.makeImage()!
}

// MARK: - High-Quality Progressive Downsampling & PNG Export

func resizeImage(_ source: CGImage, to targetSize: Int) -> CGImage {
    if source.width == targetSize && source.height == targetSize {
        return source
    }

    var current = source
    while current.width / 2 >= targetSize && current.width > targetSize {
        let nextSize = current.width / 2
        current = drawScaled(current, width: nextSize, height: nextSize)
    }
    if current.width != targetSize {
        current = drawScaled(current, width: targetSize, height: targetSize)
    }
    return current
}

func drawScaled(_ image: CGImage, width: Int, height: Int) -> CGImage {
    let ctx = CGContext(
        data: nil,
        width: width,
        height: height,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: sRGB,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!
    ctx.interpolationQuality = .high
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
    return ctx.makeImage()!
}

func savePNG(_ image: CGImage, to url: URL, dpi: Double = 72.0) throws {
    guard let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil) else {
        throw NSError(domain: "MakeIcon", code: 1, userInfo: [NSLocalizedDescriptionKey: "Failed to create PNG destination: \(url.path)"])
    }
    let props: [CFString: Any] = [
        kCGImagePropertyDPIWidth: dpi,
        kCGImagePropertyDPIHeight: dpi
    ]
    CGImageDestinationAddImage(dest, image, props as CFDictionary)
    guard CGImageDestinationFinalize(dest) else {
        throw NSError(domain: "MakeIcon", code: 2, userInfo: [NSLocalizedDescriptionKey: "Failed to write PNG: \(url.path)"])
    }
}

// MARK: - Main Execution

let fm = FileManager.default
let scriptURL = URL(fileURLWithPath: CommandLine.arguments[0]).standardizedFileURL
let repoRoot = scriptURL.deletingLastPathComponent().deletingLastPathComponent()
let resourcesDir = repoRoot.appendingPathComponent("Resources", isDirectory: true)
let iconsetDir = resourcesDir.appendingPathComponent("AppIcon.iconset", isDirectory: true)
let previewURL = resourcesDir.appendingPathComponent("AppIcon-1024.png")
let icnsURL = resourcesDir.appendingPathComponent("AppIcon.icns")

do {
    try fm.createDirectory(at: iconsetDir, withIntermediateDirectories: true)

    print("Rendering 1024x1024 master icon...")
    let master = renderMasterIcon(size: 1024)

    try savePNG(master, to: previewURL, dpi: 72.0)
    print("Saved preview: \(previewURL.path)")

    let iconsetSpecs: [(name: String, pixels: Int, dpi: Double)] = [
        ("icon_16x16.png",      16,   72.0),
        ("icon_16x16@2x.png",   32,   144.0),
        ("icon_32x32.png",      32,   72.0),
        ("icon_32x32@2x.png",   64,   144.0),
        ("icon_128x128.png",    128,  72.0),
        ("icon_128x128@2x.png", 256,  144.0),
        ("icon_256x256.png",    256,  72.0),
        ("icon_256x256@2x.png", 512,  144.0),
        ("icon_512x512.png",    512,  72.0),
        ("icon_512x512@2x.png", 1024, 144.0)
    ]

    for spec in iconsetSpecs {
        let resized = resizeImage(master, to: spec.pixels)
        let outURL = iconsetDir.appendingPathComponent(spec.name)
        try savePNG(resized, to: outURL, dpi: spec.dpi)
    }
    print("Generated all \(iconsetSpecs.count) iconset PNGs in \(iconsetDir.path)")

    let proc = Process()
    proc.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
    proc.arguments = ["-c", "icns", iconsetDir.path, "-o", icnsURL.path]
    let pipe = Pipe()
    proc.standardError = pipe
    try proc.run()
    proc.waitUntilExit()

    if proc.terminationStatus != 0 {
        let errData = pipe.fileHandleForReading.readDataToEndOfFile()
        let errStr = String(data: errData, encoding: .utf8) ?? "unknown error"
        fputs("iconutil failed (\(proc.terminationStatus)): \(errStr)\n", stderr)
        exit(proc.terminationStatus)
    }

    print("Generated ICNS: \(icnsURL.path)")
} catch {
    fputs("Error: \(error)\n", stderr)
    exit(1)
}
