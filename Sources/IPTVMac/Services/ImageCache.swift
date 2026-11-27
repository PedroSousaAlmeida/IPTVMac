import AppKit

/// Cache de capas em memória + disco (URLCache), com redução de tamanho para a grade não travar.
actor ImageCache {
    static let shared = ImageCache()

    /// Chave = tamanho + URL: a miniatura de 400px da grade não serve para o detalhe (600/1600px).
    private let memory = NSCache<NSString, NSImage>()
    /// Guardado à parte: `session.configuration` devolve uma cópia da config.
    /// Pasta própria (não o cache padrão do processo), então "Limpar cache" e `diskUsage` só
    /// enxergam as capas.
    private let urlCache: URLCache
    private let session: URLSession

    init() {
        memory.countLimit = 600
        let directory = URL.cachesDirectory.appending(components: "IPTVMac", "Posters", directoryHint: .isDirectory)
        urlCache = URLCache(memoryCapacity: 50_000_000, diskCapacity: 500_000_000, directory: directory)
        let config = URLSessionConfiguration.default
        config.urlCache = urlCache
        config.requestCachePolicy = .returnCacheDataElseLoad
        // Capa não precisa de cookie nem credencial guardada.
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.urlCredentialStorage = nil
        session = URLSession(configuration: config)
    }

    /// Apaga as capas da memória e do disco (Configurações › Biblioteca).
    func clear() {
        memory.removeAllObjects()
        urlCache.removeAllCachedResponses()
    }

    /// Bytes que o cache de capas ocupa em disco. Pode demorar um instante para refletir um
    /// `clear()` (o CFNetwork apaga em background).
    func diskUsage() -> Int { urlCache.currentDiskUsage }

    func image(for url: URL, maxPixel: CGFloat = 400) async -> NSImage? {
        // Só http(s): um `stream_icon` com `file://` não pode virar leitura de arquivo local.
        guard let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" else { return nil }
        let key = "\(Int(maxPixel))|\(url.absoluteString)" as NSString
        if let hit = memory.object(forKey: key) { return hit }
        guard let (data, _) = try? await session.data(from: url) else { return nil }
        // Decode/redimensionamento fora do actor: não segura os cache hits das outras células.
        let cg = await Task.detached(priority: .userInitiated) { Self.downsample(data, maxPixel: maxPixel) }.value
        guard let cg else { return nil }
        let image = NSImage(cgImage: cg, size: .zero)
        memory.setObject(image, forKey: key)
        return image
    }

    private static func downsample(_ data: Data, maxPixel: CGFloat) -> CGImage? {
        guard let src = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        let opts: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixel,
            kCGImageSourceCreateThumbnailWithTransform: true,
        ]
        return CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary)
    }
}
