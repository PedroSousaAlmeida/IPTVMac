import AppKit

/// Cache de capas em memória + disco (URLCache), com redução de tamanho para a grade não travar.
actor ImageCache {
    static let shared = ImageCache()

    private let memory = NSCache<NSURL, NSImage>()
    /// Guardado à parte: `session.configuration` devolve uma cópia da config.
    private let urlCache = URLCache(memoryCapacity: 50_000_000, diskCapacity: 500_000_000)
    private let session: URLSession

    init() {
        memory.countLimit = 600
        let config = URLSessionConfiguration.default
        config.urlCache = urlCache
        config.requestCachePolicy = .returnCacheDataElseLoad
        session = URLSession(configuration: config)
    }

    /// Apaga as capas da memória e do disco (Configurações › Biblioteca).
    func clear() {
        memory.removeAllObjects()
        urlCache.removeAllCachedResponses()
    }

    /// Bytes que o cache de capas ocupa em disco.
    func diskUsage() -> Int { urlCache.currentDiskUsage }

    func image(for url: URL, maxPixel: CGFloat = 400) async -> NSImage? {
        if let hit = memory.object(forKey: url as NSURL) { return hit }
        guard let (data, _) = try? await session.data(from: url) else { return nil }
        // Decode/redimensionamento fora do actor: não segura os cache hits das outras células.
        let cg = await Task.detached(priority: .userInitiated) { Self.downsample(data, maxPixel: maxPixel) }.value
        guard let cg else { return nil }
        let image = NSImage(cgImage: cg, size: .zero)
        memory.setObject(image, forKey: url as NSURL)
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
