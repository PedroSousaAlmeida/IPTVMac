import AppKit

/// Abre um stream no IINA. Erros viram mensagens fixas: o texto do sistema pode citar a URL (com a senha).
@MainActor
enum IINALauncher {
    /// Retorna a mensagem de erro para a UI, ou nil se abriu.
    static func open(_ url: URL) async -> String? {
        guard let iina = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.colliderli.iina") else {
            return "O IINA não está instalado. Instale com `brew install --cask iina` ou em iina.io."
        }
        do {
            _ = try await NSWorkspace.shared.open([url], withApplicationAt: iina,
                                                  configuration: NSWorkspace.OpenConfiguration())
            return nil
        } catch {
            return "O IINA não conseguiu abrir o filme."
        }
    }
}
