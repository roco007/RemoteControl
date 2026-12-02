import Foundation

final class YouTubeVideoResolver {
    struct Response { let statusCode: Int; let data: Data }
    typealias Transport = (URLRequest, Int, @escaping (Result<Response, Error>) -> Void) -> () -> Void
    typealias Schedule = (TimeInterval, @escaping () -> Void) -> () -> Void
    enum Failure: Error, LocalizedError, Equatable {
        case invalidQuery, unavailable, noResults, timedOut, canceled, playlistUnavailable
        var errorDescription: String? {
            switch self {
            case .invalidQuery: return "Enter a valid video search."
            case .unavailable: return "YouTube search is unavailable. No automatic retry was sent."
            case .noResults: return "No matching playable YouTube result was found."
            case .timedOut: return "YouTube search timed out."
            case .canceled: return "YouTube search was canceled."
            case .playlistUnavailable: return "YouTube did not provide a playable starting video for this playlist. No playback was requested."
            }
        }
    }
    static let shared = YouTubeVideoResolver()
    private static let bootstrapLimit = 2 * 1_024 * 1_024
    private static let searchLimit = 2 * 1_024 * 1_024
    private static let userAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36"
    private let injectedVersion: String?
    private let transport: Transport
    private let now: () -> TimeInterval
    private let schedule: Schedule
    private let cacheLock = NSLock()
    private var cachedVersion: (value: String, expires: TimeInterval)?

    init(clientVersion: String? = nil, transport: Transport? = nil,
         now: @escaping () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }, schedule: Schedule? = nil) {
        injectedVersion = clientVersion
        self.transport = transport ?? Self.anonymousTransport
        self.now = now
        self.schedule = schedule ?? Self.scheduleTimeout
    }

    @discardableResult
    func resolve(_ query: String, _ deadline: TimeInterval, _ isCurrent: @escaping () -> Bool,
                 _ completion: @escaping (Result<YouTubeMediaSelection, Error>) -> Void) -> () -> Void {
        let started = now()
        let operation = Lookup(deadline: min(deadline, started + 6), now: now, isCurrent: isCurrent, completion: completion)
        let cancel = { operation.finish(.failure(Failure.canceled)) }
        guard deadline.isFinite, started.isFinite, operation.check() else {
            operation.finish(.failure(Failure.timedOut)); return cancel
        }
        let input = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !input.isEmpty, input.utf16.count <= 240,
              !query.unicodeScalars.contains(where: { $0.value < 32 || $0.value == 127 }) else {
            operation.finish(.failure(Failure.invalidQuery)); return cancel
        }
        operation.installTimer(schedule(max(0, operation.deadline - now())) {
            operation.finish(.failure(isCurrent() ? Failure.timedOut : Failure.canceled))
        })
        guard operation.check() else { return cancel }
        if let version = versionFromCache() {
            guard Self.validVersion(version) else { operation.finish(.failure(Failure.unavailable)); return cancel }
            requestSearch(input, version: version, operation: operation)
        } else {
            var request = URLRequest(url: URL(string: "https://www.youtube.com/")!,
                                     cachePolicy: .reloadIgnoringLocalAndRemoteCacheData,
                                     timeoutInterval: max(0.001, operation.deadline - now()))
            request.httpMethod = "GET"
            request.httpShouldHandleCookies = false
            request.setValue(Self.userAgent, forHTTPHeaderField: "User-Agent")
            request.setValue("text/html", forHTTPHeaderField: "Accept")
            requestData(request, limit: Self.bootstrapLimit, operation: operation) { [self] data in
                do {
                    let version = try Self.parseClientVersion(data)
                    guard operation.check() else { return }
                    cacheLock.lock(); cachedVersion = (version, now() + 6 * 60 * 60); cacheLock.unlock()
                    requestSearch(input, version: version, operation: operation)
                } catch { operation.finish(.failure(Self.sanitized(error))) }
            }
        }
        return cancel
    }

    private func versionFromCache() -> String? {
        if let injectedVersion { return injectedVersion }
        cacheLock.lock(); defer { cacheLock.unlock() }
        guard let cachedVersion, now() < cachedVersion.expires else { self.cachedVersion = nil; return nil }
        return cachedVersion.value
    }

    private func requestSearch(_ query: String, version: String, operation: Lookup) {
        guard operation.check() else { return }
        var request = URLRequest(url: URL(string: "https://www.youtube.com/youtubei/v1/search?prettyPrint=false")!,
                                 cachePolicy: .reloadIgnoringLocalAndRemoteCacheData,
                                 timeoutInterval: max(0.001, operation.deadline - now()))
        request.httpMethod = "POST"
        request.httpShouldHandleCookies = false
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("https://www.youtube.com", forHTTPHeaderField: "Origin")
        request.setValue("1", forHTTPHeaderField: "X-Youtube-Client-Name")
        request.setValue(version, forHTTPHeaderField: "X-Youtube-Client-Version")
        request.setValue(Self.userAgent, forHTTPHeaderField: "User-Agent")
        do {
            request.httpBody = try JSONSerialization.data(withJSONObject: [
                "query": query,
                "context": ["client": ["clientName": "WEB", "clientVersion": version, "hl": "en", "gl": "IN"]],
            ])
        } catch { operation.finish(.failure(Failure.unavailable)); return }
        requestData(request, limit: Self.searchLimit, operation: operation) { data in
            do {
                let track = try Self.parseSearch(data, playlist: Self.requestsPlaylist(query))
                guard operation.check() else { return }
                operation.finish(.success(track))
            } catch { operation.finish(.failure(Self.sanitized(error))) }
        }
    }

    private func requestData(_ request: URLRequest, limit: Int, operation: Lookup,
                             consume: @escaping (Data) -> Void) {
        guard operation.check(), let token = operation.beginRequest() else { return }
        guard operation.check() else { return }
        let cancel = transport(request, limit) { result in
            guard operation.claimResponse(token), operation.check() else { return }
            switch result {
            case .success(let response):
                guard (200..<300).contains(response.statusCode), response.data.count <= limit else {
                    operation.finish(.failure(Failure.unavailable)); return
                }
                consume(response.data)
            case .failure(let error): operation.finish(.failure(Self.sanitized(error)))
            }
        }
        operation.installRequest(cancel, token: token)
    }

    static func requestsPlaylist(_ query: String) -> Bool {
        query.range(of: #"\bplay\s*lists?\b"#, options: [.regularExpression, .caseInsensitive]) != nil
    }

    static func parseSearch(_ data: Data, playlist: Bool = false) throws -> YouTubeMediaSelection {
        guard data.count <= searchLimit,
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let contents = root["contents"] as? [String: Any],
              let search = contents["twoColumnSearchResultsRenderer"] as? [String: Any],
              let primary = search["primaryContents"] as? [String: Any],
              let list = primary["sectionListRenderer"] as? [String: Any],
              let sections = list["contents"] as? [Any] else { throw Failure.unavailable }
        func identifier(_ value: Any?, playlist: Bool) -> String? {
            guard let id = value as? String, MusicBridgeWire.matches(id,
                playlist ? #"^[A-Za-z0-9_-]{1,256}\z"# : #"^[A-Za-z0-9_-]{11}\z"#) else { return nil }
            return id
        }
        func title(_ value: Any?) -> String {
            guard let text = value as? [String: Any] else { return "" }
            let runs = text["runs"] as? [[String: Any]] ?? []
            let raw = (text["simpleText"] as? String) ?? (text["content"] as? String) ?? runs.compactMap { $0["text"] as? String }.joined()
            let safe = String(String.UnicodeScalarView(raw.unicodeScalars.filter { $0.value >= 32 && $0.value != 127 }))
                .trimmingCharacters(in: .whitespacesAndNewlines)
            return String(safe.prefix(120))
        }
        func watch(_ lockup: [String: Any]) -> [String: Any]? {
            let renderer = lockup["rendererContext"] as? [String: Any]
            let context = renderer?["commandContext"] as? [String: Any]
            let tap = context?["onTap"] as? [String: Any]
            let command = tap?["innertubeCommand"] as? [String: Any]
            return command?["watchEndpoint"] as? [String: Any]
        }
        for rawSection in sections {
            guard let section = rawSection as? [String: Any],
                  let renderer = section["itemSectionRenderer"] as? [String: Any],
                  let items = renderer["contents"] as? [Any] else { continue }
            for rawItem in items {
                guard let item = rawItem as? [String: Any] else { continue }
                var id: String?, firstVideoID: String?, name = ""
                if let legacy = item[playlist ? "playlistRenderer" : "videoRenderer"] as? [String: Any] {
                    id = identifier(legacy[playlist ? "playlistId" : "videoId"], playlist: playlist)
                    name = title(legacy["title"])
                    if playlist, id != nil {
                        guard let navigation = legacy["navigationEndpoint"] as? [String: Any],
                              let endpoint = navigation["watchEndpoint"] as? [String: Any],
                              identifier(endpoint["playlistId"], playlist: true) == id,
                              let video = identifier(endpoint["videoId"], playlist: false) else { throw Failure.playlistUnavailable }
                        firstVideoID = video
                    }
                    if let navigation = legacy["navigationEndpoint"] as? [String: Any],
                       let endpoint = navigation["watchEndpoint"] as? [String: Any],
                       let endpointID = endpoint[playlist ? "playlistId" : "videoId"],
                       identifier(endpointID, playlist: playlist) != id { continue }
                } else if let lockup = item["lockupViewModel"] as? [String: Any],
                          lockup["contentType"] as? String == (playlist ? "LOCKUP_CONTENT_TYPE_PLAYLIST" : "LOCKUP_CONTENT_TYPE_VIDEO") {
                    id = identifier(lockup["contentId"], playlist: playlist)
                    guard id != nil else { continue }
                    guard let endpoint = watch(lockup),
                          let endpointID = identifier(endpoint[playlist ? "playlistId" : "videoId"], playlist: playlist) else {
                        if playlist { throw Failure.playlistUnavailable }
                        continue
                    }
                    guard endpointID == id else { continue }
                    if playlist {
                        guard let video = identifier(endpoint["videoId"], playlist: false) else { throw Failure.playlistUnavailable }
                        firstVideoID = video
                    }
                    let metadata = lockup["metadata"] as? [String: Any]
                    let details = metadata?["lockupMetadataViewModel"] as? [String: Any]
                    name = title(details?["title"])
                }
                guard let id else { continue }
                let target: YouTubeMediaSelection.Target
                if playlist {
                    guard let firstVideoID else { throw Failure.playlistUnavailable }
                    target = .playlistStartingAt(playlistID: id, videoID: firstVideoID)
                } else { target = .track(id) }
                return .init(target: target,
                    title: name.isEmpty ? (playlist ? "YouTube playlist" : "YouTube video") : name, service: .video)
            }
        }
        throw Failure.noResults
    }

    static func parseClientVersion(_ data: Data) throws -> String {
        guard data.count <= bootstrapLimit, let html = String(data: data, encoding: .utf8),
              let expression = try? NSRegularExpression(pattern: #""(?:INNERTUBE_CLIENT_VERSION|INNERTUBE_CONTEXT_CLIENT_VERSION)"\s*:\s*"([0-9.]+)""#),
              let match = expression.firstMatch(in: html, range: NSRange(html.startIndex..., in: html)),
              let range = Range(match.range(at: 1), in: html) else { throw Failure.unavailable }
        let version = String(html[range])
        guard validVersion(version) else { throw Failure.unavailable }
        return version
    }

    private static func validVersion(_ version: String) -> Bool {
        guard (5...64).contains(version.utf8.count) else { return false }
        let components = version.split(separator: ".", omittingEmptySubsequences: false)
        return (3...8).contains(components.count) && components.allSatisfy {
            !$0.isEmpty && $0.utf8.allSatisfy { (48...57).contains($0) }
        }
    }

    private static func sanitized(_ error: Error) -> Failure {
        if let failure = error as? Failure { return failure }
        if let error = error as? URLError, error.code == .timedOut { return .timedOut }
        return .unavailable
    }

    private static func scheduleTimeout(_ delay: TimeInterval, _ work: @escaping () -> Void) -> () -> Void {
        let item = DispatchWorkItem(block: work)
        DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + delay, execute: item)
        return { item.cancel() }
    }

    private static func anonymousTransport(_ request: URLRequest, _ limit: Int,
                                           _ completion: @escaping (Result<Response, Error>) -> Void) -> () -> Void {
        let transfer = AnonymousVideoTransfer(request: request, limit: limit, completion: completion)
        transfer.start()
        return { transfer.cancel() }
    }

    /// Exactly one terminal callback, and one response admission per request.
    /// Request generations handle synchronous transports and late old callbacks.
    private final class Lookup {
        let deadline: TimeInterval
        private let now: () -> TimeInterval
        private let isCurrent: () -> Bool
        private let completion: (Result<YouTubeMediaSelection, Error>) -> Void
        private let lock = NSLock()
        private var done = false, awaitingResponse = false
        private var generation: UInt64 = 0
        private var requestCancel: (() -> Void)?, timerCancel: (() -> Void)?
        init(deadline: TimeInterval, now: @escaping () -> TimeInterval, isCurrent: @escaping () -> Bool,
             completion: @escaping (Result<YouTubeMediaSelection, Error>) -> Void) {
            self.deadline = deadline; self.now = now; self.isCurrent = isCurrent; self.completion = completion
        }
        func check() -> Bool {
            lock.lock(); let live = !done; lock.unlock()
            guard live else { return false }
            guard isCurrent() else { finish(.failure(Failure.canceled)); return false }
            guard deadline.isFinite, now() < deadline else { finish(.failure(Failure.timedOut)); return false }
            lock.lock(); let stillLive = !done; lock.unlock(); return stillLive
        }
        func beginRequest() -> UInt64? {
            lock.lock(); defer { lock.unlock() }
            guard !done else { return nil }
            generation &+= 1; awaitingResponse = true; requestCancel = nil
            return generation
        }
        func claimResponse(_ token: UInt64) -> Bool {
            lock.lock(); defer { lock.unlock() }
            guard !done, generation == token, awaitingResponse else { return false }
            awaitingResponse = false; requestCancel = nil
            return true
        }
        func installRequest(_ cancel: @escaping () -> Void, token: UInt64) {
            lock.lock()
            let active = !done && generation == token && awaitingResponse
            if active { requestCancel = cancel }
            lock.unlock()
            if !active { cancel() }
        }
        func installTimer(_ cancel: @escaping () -> Void) {
            lock.lock(); let active = !done
            if active { timerCancel = cancel }
            lock.unlock(); if !active { cancel() }
        }
        func finish(_ result: Result<YouTubeMediaSelection, Error>) {
            lock.lock()
            guard !done else { lock.unlock(); return }
            done = true; awaitingResponse = false
            let request = requestCancel, timer = timerCancel
            requestCancel = nil; timerCancel = nil
            lock.unlock()
            request?(); timer?(); completion(result)
        }
    }
}

/// A fresh stateless session per transfer; bytes are capped while streaming.
/// No redirects, stored credentials, cookies, persistent cache, or login headers.
private final class AnonymousVideoTransfer: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private let request: URLRequest
    private let limit: Int
    private let lock = NSLock()
    private var completion: ((Result<YouTubeVideoResolver.Response, Error>) -> Void)?
    private var session: URLSession?
    private var task: URLSessionDataTask?
    private var status: Int?
    private var received = Data()
    init(request: URLRequest, limit: Int, completion: @escaping (Result<YouTubeVideoResolver.Response, Error>) -> Void) {
        self.request = request; self.limit = limit; self.completion = completion
    }
    func start() {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.httpCookieStorage = nil
        configuration.urlCredentialStorage = nil
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        configuration.timeoutIntervalForRequest = request.timeoutInterval
        configuration.timeoutIntervalForResource = request.timeoutInterval
        let session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
        let task = session.dataTask(with: request)
        lock.lock(); self.session = session; self.task = task; lock.unlock()
        task.resume()
    }
    func cancel() { finish(.failure(YouTubeVideoResolver.Failure.canceled)) }
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
              http.url == request.url, response.expectedContentLength <= Int64(limit) else {
            completionHandler(.cancel); finish(.failure(YouTubeVideoResolver.Failure.unavailable)); return
        }
        lock.lock(); let active = completion != nil
        if active { status = http.statusCode }
        lock.unlock()
        completionHandler(active ? .allow : .cancel)
    }
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        lock.lock()
        guard completion != nil else { lock.unlock(); return }
        guard data.count <= limit - received.count else {
            lock.unlock(); finish(.failure(YouTubeVideoResolver.Failure.unavailable)); return
        }
        received.append(data); lock.unlock()
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        lock.lock()
        guard completion != nil else { lock.unlock(); return }
        let status = status, data = received
        lock.unlock()
        if let error {
            let failure: YouTubeVideoResolver.Failure = (error as? URLError)?.code == .timedOut ? .timedOut : .unavailable
            finish(.failure(failure))
        } else if let status { finish(.success(.init(statusCode: status, data: data))) }
        else { finish(.failure(YouTubeVideoResolver.Failure.unavailable)) }
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil); finish(.failure(YouTubeVideoResolver.Failure.unavailable))
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        completionHandler(challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust
            ? .performDefaultHandling : .cancelAuthenticationChallenge, nil)
    }
    private func finish(_ result: Result<YouTubeVideoResolver.Response, Error>) {
        lock.lock()
        guard let callback = completion else { lock.unlock(); return }
        completion = nil
        let currentSession = session
        session = nil; task = nil; received.removeAll(keepingCapacity: false)
        lock.unlock()
        currentSession?.invalidateAndCancel()
        callback(result)
    }
}
