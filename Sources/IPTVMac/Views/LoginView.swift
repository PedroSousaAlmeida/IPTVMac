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
            LoginBackdrop()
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
        .onAppear { focus = .link }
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
                .foregroundStyle(.tertiary)
        }
        .padding(.horizontal, 32)
        .padding(.top, 32)
        .padding(.bottom, 22)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .strokeBorder(Color(nsColor: .separatorColor).opacity(0.6), lineWidth: 0.5)
        }
        .shadow(color: .black.opacity(0.18), radius: 32, y: 14)
        .onSubmit(submit)
        .animation(.snappy(duration: 0.25), value: showsCredentialFields)
        .animation(.snappy(duration: 0.25), value: error)
        .animation(.snappy(duration: 0.2), value: credentialsFromLink)
    }

    private var header: some View {
        VStack(spacing: 12) {
            AppGlyph()
            VStack(spacing: 4) {
                Text("IPTVMac")
                    .font(.system(size: 26, weight: .bold, design: .rounded))
                Text("Entre com os dados do seu provedor IPTV")
                    .font(.callout)
                    .foregroundStyle(.secondary)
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
                    ProgressView().controlSize(.small)
                }
                Text(isLoading ? "Conectando…" : "Entrar")
                    .fontWeight(.semibold)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 2)
        }
        .buttonStyle(.borderedProminent)
        .controlSize(.large)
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
                .foregroundStyle(isFocused ? Color.accentColor : .secondary)
                .frame(width: 18)
            content
                .textFieldStyle(.plain)
                .font(.system(size: 14))
            trailing
        }
        .padding(.horizontal, 12)
        .frame(height: 38)
        .background(Color(nsColor: .textBackgroundColor).opacity(0.65),
                    in: RoundedRectangle(cornerRadius: 9, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 9, style: .continuous)
                .strokeBorder(isFocused ? Color.accentColor.opacity(0.8) : Color(nsColor: .separatorColor),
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

/// "Ícone" do app desenhado com SF Symbol: squircle com degradê de sala de cinema.
private struct AppGlyph: View {
    var body: some View {
        RoundedRectangle(cornerRadius: 17, style: .continuous)
            .fill(LinearGradient(colors: [Color(red: 1.0, green: 0.42, blue: 0.30),
                                          Color(red: 0.80, green: 0.16, blue: 0.40),
                                          Color(red: 0.42, green: 0.12, blue: 0.52)],
                                 startPoint: .topLeading, endPoint: .bottomTrailing))
            .overlay {
                RoundedRectangle(cornerRadius: 17, style: .continuous)
                    .strokeBorder(.white.opacity(0.25), lineWidth: 0.5)
            }
            .overlay {
                Image(systemName: "play.tv.fill")
                    .font(.system(size: 32, weight: .semibold))
                    .foregroundStyle(.white)
                    .shadow(color: .black.opacity(0.25), radius: 2, y: 1)
            }
            .frame(width: 72, height: 72)
            .shadow(color: Color(red: 0.80, green: 0.16, blue: 0.40).opacity(0.35), radius: 14, y: 6)
            .accessibilityHidden(true)
    }
}

/// Fundo da janela: cor nativa com dois brilhos suaves nas cores do ícone.
private struct LoginBackdrop: View {
    var body: some View {
        ZStack {
            Color(nsColor: .windowBackgroundColor)
            RadialGradient(colors: [Color(red: 1.0, green: 0.42, blue: 0.30).opacity(0.18), .clear],
                           center: .topLeading, startRadius: 0, endRadius: 520)
            RadialGradient(colors: [Color(red: 0.42, green: 0.12, blue: 0.52).opacity(0.20), .clear],
                           center: .bottomTrailing, startRadius: 0, endRadius: 560)
        }
        .ignoresSafeArea()
    }
}
