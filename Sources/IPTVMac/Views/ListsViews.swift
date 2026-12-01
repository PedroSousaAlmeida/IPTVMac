import SwiftUI

/// Abas das Configurações. O valor fica no UserDefaults: o seletor da sidebar abre direto em "Listas".
enum SettingsTab: String {
    case account, lists, playback, library, about

    static let defaultsKey = "settings.tab"

    @MainActor
    static func open(_ tab: SettingsTab, with openSettings: OpenSettingsAction) {
        UserDefaults.standard.set(tab.rawValue, forKey: defaultsKey)
        openSettings()
    }
}

// MARK: - Seletor da sidebar

/// Topo da sidebar: lista em uso (nome + host, nunca a senha) e menu para trocar.
struct ListSwitcher: View {
    @Environment(SessionStore.self) private var session
    @Environment(\.openSettings) private var openSettings

    var body: some View {
        if let active = session.activeList {
            Menu {
                ForEach(session.lists) { list in
                    Button {
                        session.selectList(list.id)
                    } label: {
                        if list.id == session.activeListID {
                            Label(menuTitle(list), systemImage: "checkmark")
                        } else {
                            Text(menuTitle(list))
                        }
                    }
                }
                Divider()
                Button("Gerenciar listas…") { SettingsTab.open(.lists, with: openSettings) }
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: session.failoverNotice == nil ? "list.bullet.rectangle" : "arrow.triangle.branch")
                        .foregroundStyle(Theme.tungsten)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(active.name)
                            .font(.callout.weight(.semibold))
                            .lineLimit(1)
                        Text(active.host)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                    Spacer(minLength: 4)
                    Image(systemName: "chevron.up.chevron.down")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(.quaternary.opacity(0.6), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                .contentShape(Rectangle())
            }
            .menuStyle(.button)
            .buttonStyle(.plain)
            .menuIndicator(.hidden)
            .help("Lista em uso. Clique para trocar.")
            .accessibilityLabel("Lista em uso: \(active.name), \(active.host)")
        }
    }

    private func menuTitle(_ list: SavedList) -> String {
        var title = "\(list.name) — \(list.host)"
        if list.id == session.snapshot.selectedID, list.id != session.activeListID { title += " (preferida)" }
        return title
    }
}

// MARK: - Aviso de failover

/// "Lista X indisponível, usando Y", discreto no rodapé da janela, com "Voltar para X".
struct FailoverBanner: View {
    let notice: SessionStore.FailoverNotice
    @Environment(SessionStore.self) private var session

    private var unavailable: String { session.list(notice.unavailableID)?.name ?? "anterior" }
    private var using: String { session.list(notice.usingID)?.name ?? "outra lista" }
    private var preferred: String { session.list(notice.preferredID)?.name ?? "preferida" }

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: notice.preferredIsBack ? "checkmark.circle.fill" : "arrow.triangle.branch")
                .foregroundStyle(notice.preferredIsBack ? .green : Theme.tungsten)
            Text(message)
                .font(.callout)
                .lineLimit(2)
            Button("Voltar para \(preferred)") { session.returnToPreferred() }
                .buttonStyle(.bordered)
                .controlSize(.small)
            Button {
                session.dismissFailoverNotice()
            } label: {
                Image(systemName: "xmark")
            }
            .buttonStyle(.borderless)
            .help("Fechar aviso")
            .accessibilityLabel("Fechar aviso")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 9)
        .background(.regularMaterial, in: Capsule())
        .overlay(Capsule().strokeBorder(.quaternary))
        .shadow(color: .black.opacity(0.25), radius: 10, y: 4)
        .padding(.bottom, 18)
        .frame(maxWidth: 640)
        .accessibilityElement(children: .contain)
    }

    private var message: String {
        notice.preferredIsBack
            ? "A lista \(preferred) voltou a responder. Você está usando \(using)."
            : "Lista \(unavailable) indisponível, usando \(using)."
    }
}

// MARK: - Nenhuma lista respondeu

struct ListsOutageView: View {
    @Environment(SessionStore.self) private var session
    @Environment(\.openSettings) private var openSettings

    var body: some View {
        ZStack {
            Theme.velvet.ignoresSafeArea()
            CinemaEmptyState(symbol: "antenna.radiowaves.left.and.right.slash",
                             title: "Nenhuma lista respondeu",
                             message: message) {
                HStack(spacing: 12) {
                    Button {
                        session.retryAllLists()
                    } label: {
                        if session.isCheckingLists {
                            HStack(spacing: 6) {
                                ProgressView().controlSize(.small)
                                Text("Testando…")
                            }
                        } else {
                            Text("Tentar de novo")
                        }
                    }
                    .buttonStyle(TungstenButtonStyle())
                    .disabled(session.isCheckingLists)
                    .keyboardShortcut(.defaultAction)
                    Button("Ver catálogo salvo") { session.dismissOutage() }
                        .buttonStyle(.bordered)
                        .controlSize(.large)
                    Button("Gerenciar listas…") { SettingsTab.open(.lists, with: openSettings) }
                        .buttonStyle(.bordered)
                        .controlSize(.large)
                }
            }
        }
    }

    private var message: String {
        let count = session.lists.count
        var text = count == 1
            ? "A sua lista não respondeu com uma conta válida."
            : "Testamos as suas \(count) listas e nenhuma respondeu com uma conta válida."
        if let error = session.accountError?.errorDescription, let name = session.activeList?.name {
            text += " \(name): \(error)."
        }
        return text + " Pode ser o servidor fora do ar, a assinatura vencida ou a sua internet."
    }
}

// MARK: - Aba "Listas" das Configurações

struct ListsSettingsTab: View {
    @Environment(SessionStore.self) private var session
    @AppStorage(SessionStore.failoverDefaultsKey) private var failoverEnabled = true
    @State private var adding = false
    @State private var renaming: SavedList?
    @State private var renameText = ""
    @State private var removing: SavedList?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Form {
                Section {
                    if session.lists.isEmpty {
                        Text(session.phase == .loading ? "Carregando…" : "Nenhuma lista guardada.")
                            .foregroundStyle(.secondary)
                    }
                } header: {
                    HStack {
                        Label {
                            Text("Suas listas").font(Theme.section).foregroundStyle(Theme.screen)
                        } icon: {
                            Image(systemName: "list.bullet.rectangle.fill").foregroundStyle(Theme.tungsten)
                        }
                        .textCase(nil)
                        Spacer()
                        Button {
                            adding = true
                        } label: {
                            Label("Adicionar…", systemImage: "plus")
                        }
                        .disabled(session.phase == .loading)
                    }
                } footer: {
                    Text("Arraste para mudar a prioridade. Se a lista em uso cair, o app tenta as outras nesta ordem.")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            .formStyle(.grouped)
            .frame(height: session.lists.isEmpty ? 130 : 96)
            .scrollDisabled(true)

            if !session.lists.isEmpty {
                List {
                    ForEach(Array(session.lists.enumerated()), id: \.element.id) { position, list in
                        row(list, position: position + 1)
                    }
                    .onMove { session.moveLists(fromOffsets: $0, toOffset: $1) }
                }
                .listStyle(.bordered(alternatesRowBackgrounds: true))
                .frame(height: min(CGFloat(session.lists.count) * 46 + 8, 230))
                .padding(.horizontal, 20)
            }

            Form {
                Section {
                    Toggle("Trocar de lista sozinho quando a atual cair", isOn: $failoverEnabled)
                } footer: {
                    Text("Ao abrir o app ou quando a lista em uso não responder, a primeira lista que responder com "
                         + "conta válida é usada, com um aviso. Nunca troca no meio de um vídeo.")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            .formStyle(.grouped)
            .frame(height: 130)
            .scrollDisabled(true)
        }
        .sheet(isPresented: $adding) { AddListSheet() }
        .alert("Renomear lista", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } }),
               presenting: renaming) { list in
            TextField("Nome", text: $renameText)
            Button("Salvar") { session.renameList(list.id, to: renameText) }
                .disabled(SavedList.cleanName(renameText) == nil)
            Button("Cancelar", role: .cancel) {}
        } message: { list in
            Text(list.host)
        }
        .confirmationDialog(removing.map { "Remover a lista \($0.name)?" } ?? "",
                            isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
                            presenting: removing) { list in
            Button("Remover e manter histórico") { session.removeList(list.id, deleteData: false) }
            Button("Remover e apagar histórico e cache", role: .destructive) { session.removeList(list.id, deleteData: true) }
            Button("Cancelar", role: .cancel) {}
        } message: { list in
            Text(removeMessage(list))
        }
    }

    private func row(_ list: SavedList, position: Int) -> some View {
        HStack(spacing: 10) {
            Text("\(position)")
                .font(.caption.monospacedDigit())
                .foregroundStyle(.secondary)
                .frame(width: 16)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(list.name).fontWeight(.semibold).lineLimit(1)
                    if list.id == session.activeListID { badge("Em uso", color: .green) }
                    if list.id == session.snapshot.selectedID, list.id != session.activeListID {
                        badge("Preferida", color: Theme.tungsten)
                    }
                }
                Text(list.host).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer()
            Menu {
                actions(list)
            } label: {
                Image(systemName: "ellipsis.circle")
            }
            .menuStyle(.borderlessButton)
            .menuIndicator(.hidden)
            .fixedSize()
            .help("Ações da lista")
        }
        .padding(.vertical, 3)
        .contextMenu { actions(list) }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(position). \(list.name), \(list.host)")
    }

    @ViewBuilder
    private func actions(_ list: SavedList) -> some View {
        Button("Usar agora") { session.selectList(list.id) }
            .disabled(list.id == session.activeListID && list.id == session.snapshot.selectedID)
        Button("Renomear…") {
            renameText = list.name
            renaming = list
        }
        Divider()
        Button("Remover…", role: .destructive) { removing = list }
    }

    private func badge(_ text: String, color: Color) -> some View {
        Text(text)
            .font(.caption2.weight(.semibold))
            .foregroundStyle(color)
            .padding(.horizontal, 6).padding(.vertical, 1)
            .background(color.opacity(0.15), in: Capsule())
    }

    private func removeMessage(_ list: SavedList) -> String {
        var text = "Histórico, favoritos e “continuar assistindo” desta lista podem ficar guardados: "
            + "voltam se você adicionar a mesma lista de novo."
        if session.lists.count == 1 { text += " É a única lista: o app volta para a tela de login." }
        return text
    }
}

// MARK: - Adicionar lista

/// Mesmo jeito do login: aceita o link M3U inteiro (extrai servidor, usuário e senha) ou os campos.
struct AddListSheet: View {
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss

    @State private var name = ""
    @State private var link = ""
    @State private var username = ""
    @State private var password = ""
    @State private var useNow = false
    @State private var isLoading = false
    @State private var error: LoginError?
    @State private var task: Task<Void, Never>?

    private var parsed: ParsedServerLink? { ServerLinkParser.parse(link) }
    private var cleanUsername: String { username.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var canSubmit: Bool { !isLoading && parsed != nil && !cleanUsername.isEmpty && !password.isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Form {
                Section {
                    TextField("Nome da lista", text: $name, prompt: Text("Opcional (ex.: Casa)"))
                    TextField("Link ou servidor", text: $link, prompt: Text("Cole o link M3U ou http://servidor:porta"))
                        .onChange(of: link) { absorbCredentialsFromLink() }
                    TextField("Usuário", text: $username)
                        .textContentType(.username)
                    SecureField("Senha", text: $password)
                        .textContentType(.password)
                } header: {
                    Text("Adicionar lista").font(Theme.section).foregroundStyle(Theme.screen).textCase(nil)
                } footer: {
                    if let parsed, !cleanUsername.isEmpty {
                        Text("Servidor \(parsed.displayHost) · usuário \(cleanUsername)")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
                Section {
                    Toggle("Usar esta lista agora", isOn: $useNow)
                }
                if let error {
                    Section {
                        Label {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(error.errorDescription ?? "Não foi possível adicionar")
                                if let hint = error.recoverySuggestion {
                                    Text(hint).font(.caption).foregroundStyle(.secondary)
                                }
                            }
                        } icon: {
                            Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange)
                        }
                    }
                }
            }
            .formStyle(.grouped)

            HStack {
                Spacer()
                Button("Cancelar") {
                    task?.cancel()
                    dismiss()
                }
                .keyboardShortcut(.cancelAction)
                Button {
                    submit()
                } label: {
                    if isLoading {
                        HStack(spacing: 6) { ProgressView().controlSize(.small); Text("Conectando…") }
                    } else {
                        Text("Adicionar")
                    }
                }
                .keyboardShortcut(.defaultAction)
                .disabled(!canSubmit)
            }
            .padding([.horizontal, .bottom], 20)
        }
        .frame(width: 460)
        .onDisappear { task?.cancel() }
    }

    /// Link com credenciais: usuário/senha vão para os campos e no link fica só o servidor
    /// (a senha some do campo visível).
    private func absorbCredentialsFromLink() {
        guard let parsed = ServerLinkParser.parse(link), parsed.username != nil || parsed.password != nil else { return }
        if let user = parsed.username { username = user }
        if let pass = parsed.password { password = pass }
        link = parsed.server.absoluteString
    }

    private func submit() {
        guard canSubmit, let parsed else { return }
        let credentials = Credentials(server: parsed.server, username: cleanUsername, password: password)
        let name = name, useNow = useNow
        error = nil
        isLoading = true
        task = Task {
            defer { isLoading = false }
            do {
                try await session.addList(credentials, name: name, activate: useNow)
                dismiss()
            } catch is CancellationError {
            } catch let loginError as LoginError {
                error = loginError
            } catch {
                self.error = .serverUnreachable
            }
        }
    }
}
