import SwiftUI

/// Tela de login: um card centralizado. O campo principal aceita o link M3U do Xtream
/// (preenche servidor/usuário/senha sozinho) ou só o endereço do servidor.
struct LoginView: View {
    @Environment(SessionStore.self) private var session

    @State private var link = ""
    @State private var username = ""
    @State private var password = ""
    /// Usuário/senha vieram do link colado (e já foram tirados do campo, para a senha não ficar visível).
    @State private var credentialsFromLink = false
    @State private var manualEntry = false
    @State private var showPassword = false
    @State private var isLoading = false
    @State private var error: LoginError?
    @State private var loginTask: Task<Void, Never>?
    @FocusState private var focus: Field?

    private enum Field: Hashable { case link, username, password }

    private var parsed: ParsedServerLink? { ServerLinkParser.parse(link) }
    private var trimmedLink: String { link.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var showsCredentialFields: Bool {
        manualEntry || (parsed != nil && !credentialsFromLink)
    }
    private var cleanUsername: String { username.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var canSubmit: Bool {
        !isLoading && parsed != nil && !cleanUsername.isEmpty && !password.isEmpty
    }

    var body: some View {
        ZStack {
            CurtainBackdrop()
            ScrollView {
                card
                    .frame(width: 420)
                    .padding(.vertical, 40)
                    .frame(maxWidth: .infinity)
            }
            .scrollBounceBehavior(.basedOnSize)
            .scrollIndicators(.never)
            .defaultScrollAnchor(.center)
        }
        // A entrada da sala é sempre escura (cortina), mesmo com o macOS em modo claro.
        .environment(\.colorScheme, .dark)
        .tint(Theme.tungsten)
        // Vindo do logout a tela é recriada (campos limpos). O foco vai para o link mesmo que a
        // janela ainda esteja virando a principal (logout feito pela janela de Configurações).
        .defaultFocus($focus, .link)
        .onAppear { focus = .link }
        .task {
            try? await Task.sleep(for: .milliseconds(150))
            if focus == nil { focus = .link }
        }
        .onChange(of: focus) { old, _ in
            // Saiu do campo do link: extrai credenciais de qualquer forma.
            if old == .link { absorbCredentialsFromLink() }
        }
        .onDisappear { loginTask?.cancel() }
    }

    // MARK: - Card

    private var card: some View {
        VStack(spacing: 24) {
            header

            VStack(alignment: .leading, spacing: 10) {
                linkField
                linkStatus
                if showsCredentialFields {
                    credentialFields
                        .padding(.top, 4)
                        .transition(.opacity.combined(with: .move(edge: .top)))
                }
            }
            .disabled(isLoading)

            if let error {
                LoginErrorBanner(error: error)
                    .transition(.opacity.combined(with: .scale(scale: 0.97)))
            }

            submitButton

            Label("O login fica guardado no Keychain do macOS.", systemImage: "lock.fill")
                .font(.caption)
                .foregroundStyle(Theme.dim.opacity(0.8))
        }
        .padding(.horizontal, 34)
        .padding(.top, 34)
        .padding(.bottom, 22)
        .background(Theme.velvet.opacity(0.92), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay {
            // Fio de luz no topo do cartão, como a borda iluminada pela cabine de projeção.
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(LinearGradient(colors: [Theme.tungsten.opacity(0.45), .white.opacity(0.06)],
                                             startPoint: .top, endPoint: .bottom),
                              lineWidth: 0.75)
        }
        .shadow(color: .black.opacity(0.5), radius: 40, y: 20)
        .onSubmit(submit)
        .animation(.snappy(duration: 0.25), value: showsCredentialFields)
        .animation(.snappy(duration: 0.25), value: error)
        .animation(.snappy(duration: 0.2), value: credentialsFromLink)
    }

    private var header: some View {
        VStack(spacing: 12) {
            AppGlyph()
            VStack(spacing: 6) {
                Text("IPTVMac")
                    .font(.system(size: 32, weight: .bold, design: .serif))
                    .foregroundStyle(Theme.screen)
                Text("Entre com os dados do seu provedor IPTV")
                    .font(.callout)
                    .foregroundStyle(Theme.dim)
            }
        }
        .accessibilityElement(children: .combine)
    }

    // MARK: - Campos

    private var linkField: some View {
        LoginField(systemImage: "link", isFocused: focus == .link) {
            TextField("Cole seu link M3U ou URL do servidor", text: $link)
                .focused($focus, equals: .link)
                .textContentType(.URL)
                .autocorrectionDisabled()
        } trailing: {
            if !link.isEmpty && !isLoading {
                Button {
                    link = ""
                    focus = .link
                } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(.tertiary)
                }
                .buttonStyle(.plain)
                .help("Limpar")
            }
        }
        .onChange(of: link) { old, new in
            error = nil
            // Qualquer edição que não seja digitar/apagar uma letra no fim (colar, substituir,
            // corrigir no meio) já extrai as credenciais, para a senha não ficar visível.
            let typedAtEnd = abs(new.count - old.count) == 1 && (new.hasPrefix(old) || old.hasPrefix(new))
            if !typedAtEnd { absorbCredentialsFromLink() }
            if new.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, credentialsFromLink {
                username = ""
                password = ""
                credentialsFromLink = false
                manualEntry = false
            }
        }
    }

    @ViewBuilder
    private var linkStatus: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            if trimmedLink.isEmpty {
                Text("Aceita o link get.php?username=… ou só o endereço, como servidor.com:8080")
                    .foregroundStyle(.secondary)
            } else if let parsed {
                if credentialsFromLink && !manualEntry {
                    Image(systemName: "checkmark.circle.fill").foregroundStyle(.green)
                    Text(summary(parsed)).foregroundStyle(.primary)
                        .lineLimit(1).truncationMode(.middle)
                } else {
                    Image(systemName: "server.rack").foregroundStyle(.secondary)
                    Text("Servidor \(parsed.displayHost)").foregroundStyle(.secondary)
                        .lineLimit(1).truncationMode(.middle)
                }
            } else {
                Image(systemName: "exclamationmark.circle.fill").foregroundStyle(.orange)
                Text("Isso não parece um endereço de servidor.").foregroundStyle(.secondary)
            }

            Spacer(minLength: 8)

            // Só mostra o botão quando ele muda algo: sem credenciais no link, os campos são obrigatórios.
            if !showsCredentialFields || (manualEntry && (credentialsFromLink || parsed == nil)) {
                Button(manualEntry ? "Ocultar" : (credentialsFromLink ? "Editar" : "Inserir manualmente")) {
                    manualEntry.toggle()
                    if manualEntry { focus = cleanUsername.isEmpty ? .username : .password }
                }
                .buttonStyle(.link)
                .disabled(isLoading)
            }
        }
        .font(.caption)
        .padding(.horizontal, 4)
    }

    private var credentialFields: some View {
        VStack(spacing: 10) {
            LoginField(systemImage: "person", isFocused: focus == .username) {
                TextField("Usuário", text: $username)
                    .focused($focus, equals: .username)
                    .textContentType(.username)
                    .autocorrectionDisabled()
            }
            LoginField(systemImage: "key", isFocused: focus == .password) {
                Group {
                    if showPassword {
                        TextField("Senha", text: $password)
                    } else {
                        SecureField("Senha", text: $password)
                    }
                }
                .focused($focus, equals: .password)
                .textContentType(.password)
                .autocorrectionDisabled()
            } trailing: {
                Button {
                    showPassword.toggle()
                    focus = .password
                } label: {
                    Image(systemName: showPassword ? "eye.slash" : "eye")
                        .foregroundStyle(.secondary)
                        .frame(width: 20)
                        .contentTransition(.symbolEffect(.replace))
                }
                .buttonStyle(.plain)
                .help(showPassword ? "Ocultar senha" : "Mostrar senha")
                .accessibilityLabel(showPassword ? "Ocultar senha" : "Mostrar senha")
            }
        }
        .onChange(of: username) { error = nil }
        .onChange(of: password) { error = nil }
    }

    private var submitButton: some View {
        Button(action: submit) {
            HStack(spacing: 8) {
                if isLoading {
                    ProgressView().controlSize(.small).tint(Theme.onTungsten)
                }
                Text(isLoading ? "Conectando…" : "Entrar")
                    .fontWeight(.semibold)
            }
        }
        .buttonStyle(TungstenButtonStyle(fullWidth: true))
        .disabled(!canSubmit)
        .keyboardShortcut(.defaultAction)
    }

    // MARK: - Ações

    /// Se o texto do campo for um link com credenciais, move usuário/senha para o estado
    /// e deixa no campo só o endereço normalizado (a senha some da tela).
    private func absorbCredentialsFromLink() {
        guard let parsed = ServerLinkParser.parse(link),
              parsed.username != nil || parsed.password != nil else { return }
        if let user = parsed.username { username = user }
        if let pass = parsed.password { password = pass }
        credentialsFromLink = parsed.hasCredentials
        showPassword = false
        link = parsed.server.absoluteString
    }

    private func summary(_ parsed: ParsedServerLink) -> String {
        "Servidor \(parsed.displayHost) · usuário \(cleanUsername)"
    }

    private func submit() {
        guard !isLoading else { return }
        absorbCredentialsFromLink() // caso tenha digitado o link à mão e apertado Enter
        guard let parsed else {
            error = .invalidURL
            focus = .link
            return
        }
        guard !cleanUsername.isEmpty else { manualEntry = true; focus = .username; return }
        guard !password.isEmpty else { manualEntry = true; focus = .password; return }

        let credentials = Credentials(server: parsed.server, username: cleanUsername, password: password)
        error = nil
        isLoading = true
        loginTask = Task {
            defer { isLoading = false }
            do {
                try await session.login(credentials)
            } catch is CancellationError {
                // Tela saiu durante o login; nada a mostrar.
            } catch let loginError as LoginError {
                error = loginError
            } catch {
                self.error = .serverUnreachable
            }
        }
    }
}

// MARK: - Componentes

/// Campo com ícone à esquerda, fundo sutil e anel de foco na cor de destaque.
private struct LoginField<Content: View, Trailing: View>: View {
    let systemImage: String
    let isFocused: Bool
    @ViewBuilder var content: Content
    @ViewBuilder var trailing: Trailing

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: systemImage)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(isFocused ? Theme.tungsten : Theme.dim)
                .frame(width: 18)
            content
                .textFieldStyle(.plain)
                .font(.system(size: 14))
            trailing
        }
        .padding(.horizontal, 12)
        .frame(height: 38)
        .background(Theme.velvetRaised, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .strokeBorder(isFocused ? Theme.tungsten.opacity(0.85) : .white.opacity(0.08),
                              lineWidth: isFocused ? 1.5 : 0.5)
        }
        .animation(.easeOut(duration: 0.12), value: isFocused)
    }
}

extension LoginField where Trailing == EmptyView {
    init(systemImage: String, isFocused: Bool, @ViewBuilder content: () -> Content) {
        self.init(systemImage: systemImage, isFocused: isFocused, content: content, trailing: { EmptyView() })
    }
}

private struct LoginErrorBanner: View {
    let error: LoginError

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: symbol)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(tint)
                .frame(width: 18)
            VStack(alignment: .leading, spacing: 2) {
                Text(error.errorDescription ?? "Não foi possível entrar")
                    .font(.callout.weight(.semibold))
                if let suggestion = error.recoverySuggestion {
                    Text(suggestion)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .padding(12)
        .background(tint.opacity(0.10), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .strokeBorder(tint.opacity(0.25), lineWidth: 0.5)
        }
        .accessibilityElement(children: .combine)
    }

    private var symbol: String {
        switch error {
        case .offline: "wifi.slash"
        case .timeout: "clock.badge.exclamationmark"
        case .hostNotFound, .serverUnreachable, .serverError: "server.rack"
        case .secureConnectionFailed: "lock.trianglebadge.exclamationmark"
        case .invalidLogin: "person.crop.circle.badge.xmark"
        case .accountExpired: "calendar.badge.exclamationmark"
        case .accountInactive: "person.crop.circle.badge.exclamationmark"
        case .invalidURL, .unexpectedResponse, .keychain: "exclamationmark.triangle.fill"
        }
    }

    private var tint: Color {
        switch error {
        case .offline, .timeout, .serverUnreachable, .serverError, .accountExpired: .orange
        default: .red
        }
    }
}

/// "Ícone" do app: um facho de projetor (tungstênio) sobre veludo.
struct AppGlyph: View {
    var body: some View {
        RoundedRectangle(cornerRadius: 16, style: .continuous)
            .fill(LinearGradient(colors: [Theme.curtain, Color(hex: 0x2A0E16)],
                                 startPoint: .top, endPoint: .bottom))
            .overlay {
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .strokeBorder(Theme.tungsten.opacity(0.35), lineWidth: 0.75)
            }
            .overlay {
                Image(systemName: "play.fill")
                    .font(.system(size: 26, weight: .bold))
                    .foregroundStyle(Theme.tungsten)
                    .offset(x: 2)
            }
            .frame(width: 64, height: 64)
            .accessibilityHidden(true)
    }
}

/// Fundo do login: cortina de veludo com pregas e o facho do projetor vindo de cima.
/// Desenhado uma vez em `Canvas` (estático, sem animação nem blur).
struct CurtainBackdrop: View {
    var body: some View {
        Canvas { context, size in
            let full = CGRect(origin: .zero, size: size)
            context.fill(Path(full), with: .color(Color(hex: 0x12080C)))

            // Pregas: faixas verticais com degradê claro→escuro→claro, larguras variando um pouco.
            let widths: [CGFloat] = [1.0, 0.8, 1.15, 0.9, 1.05, 0.85, 1.2, 0.95]
            let base = max(size.width / 14, 60)
            var x: CGFloat = 0
            var i = 0
            while x < size.width {
                let w = base * widths[i % widths.count]
                let fold = CGRect(x: x, y: 0, width: w, height: size.height)
                context.fill(Path(fold), with: .linearGradient(
                    Gradient(stops: [
                        .init(color: Color(hex: 0x3A0C18), location: 0),
                        .init(color: Color(hex: 0x6E1527), location: 0.45),
                        .init(color: Color(hex: 0x2A0811), location: 1),
                    ]),
                    startPoint: CGPoint(x: fold.minX, y: 0),
                    endPoint: CGPoint(x: fold.maxX, y: 0)))
                x += w
                i += 1
            }

            // Escurece em baixo (chão da sala) e nas bordas.
            context.fill(Path(full), with: .linearGradient(
                Gradient(colors: [.black.opacity(0.15), .black.opacity(0.55), .black.opacity(0.9)]),
                startPoint: .zero, endPoint: CGPoint(x: 0, y: size.height)))

            // Facho do projetor: cone de luz quente de cima para o centro.
            context.fill(Path(full), with: .radialGradient(
                Gradient(colors: [Color(hex: 0xF2B65A).opacity(0.28), .clear]),
                center: CGPoint(x: size.width / 2, y: -size.height * 0.1),
                startRadius: 0, endRadius: max(size.width, size.height) * 0.7))
        }
        .ignoresSafeArea()
        .accessibilityHidden(true)
    }
}
