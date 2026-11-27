import Foundation

/// Preferências de reprodução (aba Reprodução das Configurações). Nada sensível: UserDefaults.
///
/// Chaves (as mesmas usadas pelos `@AppStorage` da tela de Configurações):
/// - `player.audioLanguage`      String, código ISO 639-2 ("por", "eng"…) ou "" = automático
/// - `player.subtitleLanguage`   String, idem
/// - `player.subtitlesEnabled`   Bool, legenda ligada ao abrir (padrão false)
/// - `player.hardwareDecoding`   Bool, decodificação por hardware VideoToolbox (padrão true)
/// - `player.initialVolume`      Int 0...100 (padrão 100)
/// - `player.alwaysOpenInIINA`   Bool, "Assistir" abre direto no IINA (padrão false)
///
/// Para o player (libmpv), use `PlayerPreferences.current` ao abrir o vídeo:
/// `alang`/`slang` = `mpvAudioLanguages`/`mpvSubtitleLanguages`, `sid` = "auto" ou "no"
/// conforme `subtitlesEnabled`, `hwdec` = `mpvHardwareDecoding`, `volume` = `initialVolume`.
struct PlayerPreferences: Equatable, Sendable {
    enum Key {
        static let audioLanguage = "player.audioLanguage"
        static let subtitleLanguage = "player.subtitleLanguage"
        static let subtitlesEnabled = "player.subtitlesEnabled"
        static let hardwareDecoding = "player.hardwareDecoding"
        static let initialVolume = "player.initialVolume"
        static let alwaysOpenInIINA = "player.alwaysOpenInIINA"
    }

    enum Default {
        static let audioLanguage = "por"
        static let subtitleLanguage = "por"
        static let subtitlesEnabled = false
        static let hardwareDecoding = true
        static let initialVolume = 100
        static let alwaysOpenInIINA = false
    }

    /// Idiomas oferecidos na tela. "" = deixar o arquivo decidir.
    static let languages: [(code: String, name: String)] = [
        ("", "Automático"),
        ("por", "Português"),
        ("eng", "Inglês"),
        ("spa", "Espanhol"),
        ("fra", "Francês"),
        ("ita", "Italiano"),
        ("deu", "Alemão"),
        ("jpn", "Japonês"),
        ("kor", "Coreano"),
    ]

    var audioLanguage: String
    var subtitleLanguage: String
    var subtitlesEnabled: Bool
    var hardwareDecoding: Bool
    var initialVolume: Int
    var alwaysOpenInIINA: Bool

    /// Lê do UserDefaults agora (thread-safe; pode chamar de qualquer thread).
    static var current: PlayerPreferences { PlayerPreferences(defaults: .standard) }

    init(defaults: UserDefaults) {
        func string(_ key: String, _ fallback: String) -> String { defaults.string(forKey: key) ?? fallback }
        func bool(_ key: String, _ fallback: Bool) -> Bool {
            defaults.object(forKey: key) == nil ? fallback : defaults.bool(forKey: key)
        }
        audioLanguage = Self.sanitized(string(Key.audioLanguage, Default.audioLanguage))
        subtitleLanguage = Self.sanitized(string(Key.subtitleLanguage, Default.subtitleLanguage))
        subtitlesEnabled = bool(Key.subtitlesEnabled, Default.subtitlesEnabled)
        hardwareDecoding = bool(Key.hardwareDecoding, Default.hardwareDecoding)
        let volume = defaults.object(forKey: Key.initialVolume) == nil
            ? Default.initialVolume : defaults.integer(forKey: Key.initialVolume)
        initialVolume = min(max(volume, 0), 100)
        alwaysOpenInIINA = bool(Key.alwaysOpenInIINA, Default.alwaysOpenInIINA)
    }

    /// Lista para `alang` da mpv (inclui variantes de 2 letras que os arquivos também usam). "" = automático.
    var mpvAudioLanguages: String { Self.mpvList(audioLanguage) }
    /// Lista para `slang` da mpv.
    var mpvSubtitleLanguages: String { Self.mpvList(subtitleLanguage) }
    /// Valor de `hwdec` da mpv.
    var mpvHardwareDecoding: String { hardwareDecoding ? "videotoolbox" : "no" }

    private static func mpvList(_ code: String) -> String {
        switch code {
        case "": ""
        case "por": "por,pt,pob,pt-BR"
        case "eng": "eng,en"
        case "spa": "spa,es"
        case "fra": "fra,fre,fr"
        case "ita": "ita,it"
        case "deu": "deu,ger,de"
        case "jpn": "jpn,ja"
        case "kor": "kor,ko"
        default: code
        }
    }

    /// Só letras e hífen, curto: o valor vai para opção da mpv.
    private static func sanitized(_ code: String) -> String {
        let ok = code.count <= 8 && code.allSatisfy { $0.isASCII && ($0.isLetter || $0 == "-") }
        return ok ? code.lowercased() : ""
    }
}
