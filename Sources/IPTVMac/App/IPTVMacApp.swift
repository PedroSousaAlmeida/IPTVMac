import SwiftUI

@main
struct IPTVMacApp: App {
    @State private var session = SessionStore()

    var body: some Scene {
        WindowGroup("IPTVMac") {
            RootView()
                .environment(session)
                .frame(minWidth: 900, minHeight: 600)
        }
    }
}

struct RootView: View {
    @Environment(SessionStore.self) private var session

    var body: some View {
        if let client = session.client {
            MoviesView(client: client)
        } else {
            LoginView()
        }
    }
}
