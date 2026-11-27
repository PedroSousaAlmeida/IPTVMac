import AppKit
import SwiftUI

/// Direção visual "Sala de projeção": veludo escuro (bordô quase preto), luz de projetor
/// (tungstênio) como único destaque e títulos em serifa (New York), como cartela de cinema.
/// As capas são as protagonistas; o resto fica quieto.
enum Theme {
    // MARK: Cores (adaptam a claro/escuro)

    /// Fundo da sala. Escuro: veludo bordô quase preto. Claro: papel de ingresso.
    static let velvet = Color.adaptive(light: 0xF5EFEA, dark: 0x170D11)
    /// Superfície levemente acima do fundo (placeholders, skeleton, cartões).
    static let velvetRaised = Color.adaptive(light: 0xE9DFD8, dark: 0x26161D)
    /// Texto principal: branco quente de tela de projeção.
    static let screen = Color.adaptive(light: 0x24151A, dark: 0xF4ECE2)
    /// Texto secundário.
    static let dim = Color.adaptive(light: 0x6E5C61, dark: 0xA8969A)
    /// Luz do projetor: seleção, nota, botão principal.
    static let tungsten = Color.adaptive(light: 0xB26A12, dark: 0xF2B65A)
    /// Texto sobre o tungstênio.
    static let onTungsten = Color.adaptive(light: 0xFFF8EE, dark: 0x1E1013)
    /// Cortina: vermelho profundo, só em fundos.
    static let curtain = Color(hex: 0x6E1527)

    // MARK: Tipografia

    static let display = Font.system(size: 34, weight: .bold, design: .serif)
    static let title = Font.system(size: 24, weight: .semibold, design: .serif)
    static let section = Font.system(size: 17, weight: .semibold, design: .serif)
    static let posterTitle = Font.system(size: 12, weight: .medium)
    static let meta = Font.system(size: 12, weight: .regular)

    // MARK: Medidas

    static let posterRadius: CGFloat = 6
    static let gutter: CGFloat = 24
}

extension Color {
    init(hex: UInt32) {
        self.init(nsColor: NSColor(hex: hex))
    }

    static func adaptive(light: UInt32, dark: UInt32) -> Color {
        Color(nsColor: NSColor(name: nil) { appearance in
            let isDark = appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            return NSColor(hex: isDark ? dark : light)
        })
    }
}

private extension NSColor {
    convenience init(hex: UInt32) {
        self.init(srgbRed: CGFloat((hex >> 16) & 0xFF) / 255,
                  green: CGFloat((hex >> 8) & 0xFF) / 255,
                  blue: CGFloat(hex & 0xFF) / 255,
                  alpha: 1)
    }
}

/// Botão principal: retângulo de luz de projetor, texto escuro.
struct TungstenButtonStyle: ButtonStyle {
    var fullWidth = false
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(Theme.onTungsten)
            .padding(.horizontal, 20)
            .frame(maxWidth: fullWidth ? .infinity : nil)
            .frame(height: 36)
            .background(Theme.tungsten.opacity(isEnabled ? 1 : 0.35),
                        in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .opacity(configuration.isPressed ? 0.8 : 1)
            .contentShape(Rectangle())
    }
}

/// Botão secundário: contorno fino em branco de tela, sem preenchimento (fica atrás do tungstênio).
struct OutlineButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 14, weight: .medium))
            .foregroundStyle(Theme.screen.opacity(isEnabled ? 0.92 : 0.4))
            .padding(.horizontal, 18)
            .frame(height: 36)
            .background(Theme.screen.opacity(configuration.isPressed ? 0.12 : 0.04),
                        in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .strokeBorder(Theme.screen.opacity(0.22), lineWidth: 1)
            }
            .contentShape(Rectangle())
    }
}

/// Ícone da categoria a partir do nome (heurística por palavra-chave; nomes variam por provedor).
enum CategoryIcon {
    private static let table: [(keys: [String], symbol: String)] = [
        (["4k", "uhd"], "4k.tv"),
        (["lancamento", "estreia", "cinema", "novidade"], "ticket"),
        (["acao", "aventura", "action"], "flame"),
        (["terror", "horror"], "moon.haze"),
        (["suspense", "thriller", "policial", "crime", "misterio"], "magnifyingglass"),
        (["comedia", "comedy"], "theatermasks"),
        (["romance", "romant"], "heart"),
        (["drama"], "theatermask.and.paintbrush"),
        (["anima", "infantil", "kids", "desenho", "crianca"], "balloon"),
        (["familia"], "figure.2.and.child.holdinghands"),
        (["document"], "globe.americas"),
        (["ficcao", "sci-fi", "scifi"], "sparkles"),
        (["fantasia", "anime"], "wand.and.stars"),
        (["guerra", "war"], "shield"),
        (["faroeste", "western"], "sun.dust"),
        (["music", "show"], "music.note"),
        (["heroi", "marvel", "dc "], "bolt"),
        (["legendad"], "captions.bubble"),
        (["nacional", "brasil"], "flag"),
        (["religi", "gospel", "biblic"], "book"),
        (["esporte", "sport"], "sportscourt"),
    ]

    static func symbol(for name: String) -> String {
        let key = Movie.normalize(name)
        return table.first { entry in entry.keys.contains { key.contains($0) } }?.symbol ?? "film"
    }
}
