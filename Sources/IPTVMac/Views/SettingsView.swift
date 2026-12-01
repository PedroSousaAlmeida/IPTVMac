import AppKit
import SwiftUI

/// Configurações do app (cena `Settings`, abre com ⌘,). Abas: Conta, Listas, Reprodução, Biblioteca, Sobre.
struct SettingsView: View {
    @AppStorage(SettingsTab.defaultsKey) private var tab = SettingsTab.account.rawValue

    var body: some View {
        TabView(selection: $tab) {
            AccountSettingsTab()
                .tabItem { Label("Conta", systemImage: "person.crop.circle") }
                .tag(SettingsTab.account.rawValue)
            ListsSettingsTab()
                .tabItem { Label("Listas", systemImage: "list.bullet.rectangle") }
                .tag(SettingsTab.lists.rawValue)
            PlaybackSettingsTab()
                .tabItem { Label("Reprodução", systemImage: "play.rectangle") }
                .tag(SettingsTab.playback.rawValue)
            LibrarySettingsTab()
                .tabItem { Label("Biblioteca", systemImage: "film.stack") }
                .tag(SettingsTab.library.rawValue)
            AboutSettingsTab()
                .tabItem { Label("Sobre", systemImage: "info.circle") }
                .tag(SettingsTab.about.rawValue)
        }
        .frame(width: 540)
        .tint(Theme.tungsten)
    }
}

/// Engrenagem para a toolbar/sidebar da tela principal: abre as Configurações.
struct SettingsButton: View {
    var body: some View {
        SettingsLink {
            Label("Configurações", systemImage: "gearshape")
        }
        .help("Configurações (⌘,)")
    }
}

// MARK: - Conta

private struct AccountSettingsTab: View {
    @Environment(SessionStore.self) private var session
    @AppStorage(SettingsTab.defaultsKey) private var tab = SettingsTab.account.rawValue

    var body: some View {
        Group {
            if session.phase == .loggedIn, let list = session.activeList {
                form(list)
            } else {
                ContentUnavailableView {
                    Label(session.phase == .loading ? "Carregando conta…" : "Nenhuma conta conectada",
                          systemImage: "person.crop.circle.badge.questionmark")
                } description: {
                    Text("Entre com os dados do seu provedor na janela principal.")
                }
                .frame(height: 260)
            }
        }
        // Por fase, não onAppear: se Ajustes abrir antes do login concluir, busca quando entrar.
        .task(id: session.phase) {
            if session.phase == .loggedIn, session.account == nil { session.refreshAccount() }
        }
    }

    private func form(_ list: SavedList) -> some View {
        Form {
            Section {
                LabeledContent("Lista ativa", value: list.name)
                LabeledContent("Servidor", value: list.host)
                LabeledContent("Usuário", value: list.credentials.username)
                if let notice = session.failoverNotice, let preferred = session.list(notice.preferredID) {
                    Label("Em uso no lugar de \(preferred.name), que não respondeu.", systemImage: "arrow.triangle.branch")
                        .font(.callout)
                        .foregroundStyle(Theme.tungsten)
                }
            } header: {
                SettingsHeader(title: "Sua conta", systemImage: "person.crop.circle.fill")
            }

            Section {
                LabeledContent("Status") { statusView }
                LabeledContent("Expira em", value: expiration)
                LabeledContent("Conexões", value: connections)
                if session.account?.isTrial == true {
                    LabeledContent("Tipo", value: "Teste")
                }
                if let error = session.accountError {
                    Label(error.errorDescription ?? "Não foi possível consultar a conta",
                          systemImage: "exclamationmark.triangle.fill")
                        .foregroundStyle(.orange)
                        .font(.callout)
                }
            } header: {
                HStack {
                    Text("Assinatura")
                    Spacer()
                    Button {
                        session.refreshAccount()
                    } label: {
                        Label("Atualizar", systemImage: "arrow.clockwise").labelStyle(.iconOnly)
                    }
                    .buttonStyle(.borderless)
                    .disabled(session.isLoadingAccount)
                    .help("Consultar o provedor de novo")
                }
            }

            Section {
                HStack {
                    Text(session.lists.count == 1
                         ? "Adicione outras listas para trocar entre elas e ter reserva se esta cair."
                         : "Você tem \(session.lists.count) listas. Troque, reordene ou remova na aba Listas.")
                        .font(.callout)
                        .foregroundStyle(.secondary)
                    Spacer()
                    Button("Gerenciar listas…") { tab = SettingsTab.lists.rawValue }
                }
            }
        }
        .formStyle(.grouped)
        .frame(height: 440)
    }

    @ViewBuilder
    private var statusView: some View {
        if session.isLoadingAccount && session.account == nil {
            ProgressView().controlSize(.small)
        } else if let status = session.account?.status {
            let active = status.lowercased() == "active"
            Label(Self.statusName(status), systemImage: active ? "checkmark.circle.fill" : "exclamationmark.circle.fill")
                .foregroundStyle(active ? .green : .orange)
        } else {
            Text("—").foregroundStyle(.secondary)
        }
    }

    private var expiration: String {
        guard let account = session.account else { return session.isLoadingAccount ? "…" : "—" }
        guard let date = account.expiresAt else { return "Sem data (ilimitada)" }
        let day = date.formatted(date: .abbreviated, time: .omitted)
        return date < .now ? "\(day) (expirada)" : "\(day) (\(date.formatted(.relative(presentation: .named))))"
    }

    private var connections: String {
        guard let account = session.account else { return session.isLoadingAccount ? "…" : "—" }
        switch (account.activeConnections, account.maxConnections) {
        case let (active?, max?): return "\(active) em uso de \(max)"
        case let (nil, max?): return "Até \(max)"
        case let (active?, nil): return "\(active) em uso"
        default: return "—"
        }
    }

    static func statusName(_ status: String) -> String {
        switch status.lowercased() {
        case "active": "Ativa"
        case "expired": "Expirada"
        case "banned": "Bloqueada"
        case "disabled": "Desativada"
        default: status
        }
    }
}

// MARK: - Reprodução

private struct PlaybackSettingsTab: View {
    private typealias Key = PlayerPreferences.Key
    private typealias Default = PlayerPreferences.Default

    @AppStorage(Key.audioLanguage) private var audioLanguage = Default.audioLanguage
    @AppStorage(Key.subtitleLanguage) private var subtitleLanguage = Default.subtitleLanguage
    @AppStorage(Key.subtitlesEnabled) private var subtitlesEnabled = Default.subtitlesEnabled
    @AppStorage(Key.hardwareDecoding) private var hardwareDecoding = Default.hardwareDecoding
    @AppStorage(Key.initialVolume) private var initialVolume = Default.initialVolume
    @AppStorage(Key.alwaysOpenInIINA) private var alwaysOpenInIINA = Default.alwaysOpenInIINA

    var body: some View {
        Form {
            Section {
                languagePicker("Áudio preferido", selection: $audioLanguage)
                languagePicker("Legenda preferida", selection: $subtitleLanguage)
                Toggle("Ligar legendas ao abrir", isOn: $subtitlesEnabled)
            } header: {
                SettingsHeader(title: "Idiomas", systemImage: "captions.bubble.fill")
            } footer: {
                Text("Vale quando o filme tem mais de uma faixa. Sem a preferida, toca a padrão do arquivo.")
                    .settingsFootnote()
            }

            Section("Vídeo e som") {
                Toggle("Decodificação por hardware", isOn: $hardwareDecoding)
                LabeledContent("Volume inicial") {
                    HStack(spacing: 8) {
                        Image(systemName: "speaker.fill").foregroundStyle(.secondary)
                        Slider(value: volumeBinding, in: 0...100, step: 5)
                            .frame(width: 180)
                        Text("\(initialVolume)%")
                            .monospacedDigit()
                            .frame(width: 40, alignment: .trailing)
                    }
                }
            }

            Section {
                Toggle("Abrir sempre no IINA", isOn: $alwaysOpenInIINA)
            } footer: {
                Text("“Assistir” abre o filme direto no IINA em vez do player do app. Requer o IINA instalado.")
                    .settingsFootnote()
            }
        }
        .formStyle(.grouped)
        .frame(height: 440)
    }

    private var volumeBinding: Binding<Double> {
        Binding { Double(initialVolume) } set: { initialVolume = Int($0.rounded()) }
    }

    private func languagePicker(_ title: String, selection: Binding<String>) -> some View {
        Picker(title, selection: selection) {
            ForEach(PlayerPreferences.languages, id: \.code) { language in
                Text(language.name).tag(language.code)
            }
        }
    }
}

// MARK: - Biblioteca

private struct LibrarySettingsTab: View {
    @Environment(SessionStore.self) private var session
    @State private var summary: LibraryStorage.Summary?
    @State private var posterBytes: Int64 = 0
    @State private var confirmClear = false
    @State private var isClearing = false
    @State private var refreshRequested = false

    var body: some View {
        Form {
            Section {
                LabeledContent("Última atualização", value: lastUpdated)
                LabeledContent("Espaço em disco", value: diskUsage)
            } header: {
                SettingsHeader(title: "Catálogo", systemImage: "film.stack.fill")
            } footer: {
                Text("A lista de filmes e séries fica salva para o app abrir na hora; ela se atualiza sozinha ao abrir.")
                    .settingsFootnote()
            }

            Section {
                HStack {
                    Text(refreshRequested ? "Atualizando na janela principal…" : "Baixar a lista do provedor de novo.")
                        .foregroundStyle(.secondary)
                    Spacer()
                    Button("Atualizar agora") {
                        session.requestCatalogRefresh()
                        refreshRequested = true
                    }
                    .disabled(session.phase != .loggedIn)
                }
                HStack {
                    Text("Apaga catálogo e capas salvos. Nada da conta é apagado.")
                        .foregroundStyle(.secondary)
                    Spacer()
                    Button("Limpar cache…", role: .destructive) { confirmClear = true }
                        .disabled(isClearing)
                }
            }
        }
        .formStyle(.grouped)
        .frame(height: 320)
        .task(id: session.catalogRefreshRequest) { await loadSummary() }
        .task(id: refreshRequested) {
            // O catálogo grava em disco alguns segundos depois de baixar: relê o resumo.
            guard refreshRequested else { return }
            try? await Task.sleep(for: .seconds(8))
            refreshRequested = false
            await loadSummary()
        }
        .confirmationDialog("Limpar o cache de capas e catálogo?", isPresented: $confirmClear) {
            Button("Limpar", role: .destructive) { Task { await clear() } }
            Button("Cancelar", role: .cancel) {}
        } message: {
            Text("A próxima abertura baixa tudo de novo do provedor, o que pode levar alguns segundos.")
        }
    }

    private var lastUpdated: String {
        guard let summary else { return "…" }
        guard let date = summary.lastUpdated else { return "Nunca" }
        return date.formatted(date: .abbreviated, time: .shortened)
            + " (\(date.formatted(.relative(presentation: .named))))"
    }

    private var diskUsage: String {
        guard let summary else { return "…" }
        let total = (summary.catalogBytes + posterBytes).formatted(.byteCount(style: .file))
        return "\(total) (catálogo \(summary.catalogBytes.formatted(.byteCount(style: .file))), "
            + "capas \(posterBytes.formatted(.byteCount(style: .file))))"
    }

    private func loadSummary() async {
        let catalog = await Task.detached(priority: .utility) { LibraryStorage.summary() }.value
        let posters = await ImageCache.shared.diskUsage()
        summary = catalog
        posterBytes = Int64(posters)
    }

    private func clear() async {
        isClearing = true
        defer { isClearing = false }
        await Task.detached(priority: .userInitiated) { LibraryStorage.deleteAllCatalogs() }.value
        await ImageCache.shared.clear()
        await loadSummary()
    }
}

// MARK: - Sobre

private struct AboutSettingsTab: View {
    private var version: String {
        let info = Bundle.main.infoDictionary
        let short = info?["CFBundleShortVersionString"] as? String
        return short.map { "Versão \($0)" } ?? "Versão de desenvolvimento"
    }

    var body: some View {
        VStack(spacing: 14) {
            Image(nsImage: NSApp.applicationIconImage)
                .resizable()
                .frame(width: 96, height: 96)
                .accessibilityHidden(true)
            VStack(spacing: 4) {
                Text("IPTVMac")
                    .font(Theme.title)
                    .foregroundStyle(Theme.screen)
                Text(version)
                    .font(.callout)
                    .foregroundStyle(Theme.dim)
            }
            Text("O IPTVMac é só um player. Ele não fornece, hospeda nem vende nenhum conteúdo: "
                 + "filmes e séries vêm do provedor IPTV que você contratou, e o uso é responsabilidade sua.")
                .font(.callout)
                .foregroundStyle(Theme.dim)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: 400)
            Text("Reprodução com libmpv.")
                .font(.caption)
                .foregroundStyle(Theme.dim.opacity(0.8))
        }
        .padding(32)
        .frame(maxWidth: .infinity)
        .frame(height: 320)
    }
}

// MARK: - Componentes

/// Cabeçalho de seção na tipografia da sala (serifa) com ícone em tungstênio.
private struct SettingsHeader: View {
    let title: String
    let systemImage: String

    var body: some View {
        Label {
            Text(title).font(Theme.section).foregroundStyle(Theme.screen)
        } icon: {
            Image(systemName: systemImage).foregroundStyle(Theme.tungsten)
        }
        .textCase(nil)
    }
}

private extension Text {
    func settingsFootnote() -> some View {
        font(.caption).foregroundStyle(.secondary)
    }
}
