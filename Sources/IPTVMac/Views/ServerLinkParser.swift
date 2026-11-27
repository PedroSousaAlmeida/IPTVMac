import Foundation

/// Resultado da interpretação do que o usuário colou no campo de servidor.
struct ParsedServerLink: Equatable, Sendable {
    /// Endereço base normalizado (ex: `http://servidor.com:8080`), sem query, sem barra final
    /// e sem endpoints conhecidos (`/get.php`, `/player_api.php`...).
    let server: URL
    let username: String?
    let password: String?

    var hasCredentials: Bool { username != nil && password != nil }

    /// `host[:porta]`, para mostrar ao usuário sem expor credenciais.
    var displayHost: String {
        let host = server.host() ?? server.absoluteString
        return server.port.map { "\(host):\($0)" } ?? host
    }
}

/// Converte link M3U do Xtream (`get.php?username=U&password=P&type=m3u_plus...`) ou um endereço
/// solto (`servidor.com:8080/`) em servidor + credenciais. Função pura, sem rede.
enum ServerLinkParser {
    /// Últimos segmentos de caminho que são endpoints do painel, não parte do endereço base.
    private static let endpointNames: Set<String> = [
        "get.php", "player_api.php", "panel_api.php", "xmltv.php", "c",
    ]
    private static let endpointSuffixes = [".php", ".m3u", ".m3u8"]

    static func parse(_ raw: String) -> ParsedServerLink? {
        var text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !text.contains(where: \.isWhitespace) else { return nil }

        let lower = text.lowercased()
        if !lower.hasPrefix("http://") && !lower.hasPrefix("https://") {
            // Outro esquema (rtmp://, ftp://...) não serve; sem esquema, assume http (padrão IPTV).
            if lower.contains("://") { return nil }
            text = "http://" + text
        }

        guard var comps = URLComponents(string: text),
              let host = comps.host?.lowercased(), isPlausibleHost(host)
        else { return nil }

        // Credenciais: query (?username=&password=) ou userinfo (http://u:p@host).
        let items = comps.queryItems ?? []
        func query(_ name: String) -> String? {
            items.first { $0.name.lowercased() == name }?.value.flatMap(nonEmpty)
        }
        let username = query("username") ?? comps.user.flatMap(nonEmpty)
        let password = query("password") ?? comps.password.flatMap(nonEmpty)

        var segments = comps.path.split(separator: "/").map(String.init)
        if let last = segments.last?.lowercased(),
           endpointNames.contains(last) || endpointSuffixes.contains(where: last.hasSuffix) {
            segments.removeLast()
        }

        comps.scheme = comps.scheme?.lowercased()
        comps.host = host
        comps.user = nil
        comps.password = nil
        comps.query = nil
        comps.fragment = nil
        comps.path = segments.isEmpty ? "" : "/" + segments.joined(separator: "/")

        guard let server = comps.url else { return nil }
        return ParsedServerLink(server: server, username: username, password: password)
    }

    private static func isPlausibleHost(_ host: String) -> Bool {
        // "servidor.com", "10.0.0.5", "[::1]" ou "localhost". Evita aceitar "abc" digitado pela metade.
        host == "localhost" || host.contains(".") || host.contains(":")
    }

    private static func nonEmpty(_ s: String) -> String? {
        let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? nil : t
    }
}
