import Foundation

actor XtreamAPIClient {
    private let credentials: IPTVCredentials
    private let session: URLSession
    private let decoder: JSONDecoder

    init(credentials: IPTVCredentials, session: URLSession = .shared) {
        self.credentials = credentials
        self.session = session
        self.decoder = JSONDecoder()
    }

    func authenticate() async throws -> AuthResponse {
        try await get(AuthResponse.self)
    }

    func liveCategories() async throws -> [Category] {
        try await get([Category].self, action: "get_live_categories")
    }

    func liveStreams(categoryId: String? = nil) async throws -> [LiveChannel] {
        var params: [String: String] = [:]
        if let categoryId, categoryId != "all" {
            params["category_id"] = categoryId
        }
        return try await get([LiveChannel].self, action: "get_live_streams", extra: params)
    }

    func vodCategories() async throws -> [Category] {
        try await get([Category].self, action: "get_vod_categories")
    }

    func vodStreams(categoryId: String? = nil) async throws -> [VODItem] {
        var params: [String: String] = [:]
        if let categoryId, categoryId != "all" {
            params["category_id"] = categoryId
        }
        return try await get([VODItem].self, action: "get_vod_streams", extra: params)
    }

    func seriesCategories() async throws -> [Category] {
        try await get([Category].self, action: "get_series_categories")
    }

    func seriesList(categoryId: String? = nil) async throws -> [SeriesItem] {
        var params: [String: String] = [:]
        if let categoryId, categoryId != "all" {
            params["category_id"] = categoryId
        }
        return try await get([SeriesItem].self, action: "get_series", extra: params)
    }

    func seriesInfo(seriesId: Int) async throws -> SeriesInfoResponse {
        try await get(SeriesInfoResponse.self, action: "get_series_info", extra: ["series_id": String(seriesId)])
    }

    func shortEPG(streamId: Int, limit: Int = 12) async throws -> [EPGListing] {
        let response = try await get(
            ShortEPGResponse.self,
            action: "get_short_epg",
            extra: [
                "stream_id": String(streamId),
                "limit": String(limit)
            ]
        )
        return response.epgListings ?? []
    }

    func fullEPG(streamId: Int) async throws -> [EPGListing] {
        let response = try await get(
            ShortEPGResponse.self,
            action: "get_simple_data_table",
            extra: ["stream_id": String(streamId)]
        )
        return response.epgListings ?? []
    }

    nonisolated func liveStreamURL(streamId: Int, preferHLS: Bool = true) -> URL {
        let ext = preferHLS ? "m3u8" : "ts"
        return streamURL(path: "live", resourceId: String(streamId), fileExtension: ext)
    }

    nonisolated func movieStreamURL(streamId: Int, extension ext: String?) -> URL {
        let fileExt = (ext?.isEmpty == false) ? ext! : "mp4"
        return streamURL(path: "movie", resourceId: String(streamId), fileExtension: fileExt)
    }

    nonisolated func seriesStreamURL(episodeId: String, extension ext: String?) -> URL {
        let fileExt = (ext?.isEmpty == false) ? ext! : "mp4"
        return streamURL(path: "series", resourceId: episodeId, fileExtension: fileExt)
    }

    private nonisolated func streamURL(path: String, resourceId: String, fileExtension: String) -> URL {
        let encodedUser = credentials.username.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? credentials.username
        let encodedPass = credentials.password.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? credentials.password
        let raw = "\(credentials.normalizedServerURL)/\(path)/\(encodedUser)/\(encodedPass)/\(resourceId).\(fileExtension)"
        return URL(string: raw) ?? URL(fileURLWithPath: "/")
    }

    private func get<T: Decodable>(
        _ type: T.Type,
        action: String? = nil,
        extra: [String: String] = [:]
    ) async throws -> T {
        let url = try makeURL(action: action, extra: extra)
        var request = URLRequest(url: url)
        request.timeoutInterval = 30
        request.setValue("application/json", forHTTPHeaderField: "Accept")

        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw APIError.invalidResponse
        }
        guard (200...299).contains(http.statusCode) else {
            throw APIError.httpStatus(http.statusCode)
        }

        do {
            return try decoder.decode(T.self, from: data)
        } catch {
            if let body = String(data: data, encoding: .utf8), body.contains("\"auth\":0") {
                throw APIError.authenticationFailed
            }
            throw APIError.decoding(error)
        }
    }

    private func makeURL(action: String?, extra: [String: String]) throws -> URL {
        guard var components = URLComponents(string: "\(credentials.normalizedServerURL)/player_api.php") else {
            throw APIError.invalidURL
        }
        var items = [
            URLQueryItem(name: "username", value: credentials.username),
            URLQueryItem(name: "password", value: credentials.password)
        ]
        if let action {
            items.append(URLQueryItem(name: "action", value: action))
        }
        for (key, value) in extra {
            items.append(URLQueryItem(name: key, value: value))
        }
        components.queryItems = items
        guard let url = components.url else {
            throw APIError.invalidURL
        }
        return url
    }
}

enum APIError: LocalizedError {
    case invalidURL
    case invalidResponse
    case httpStatus(Int)
    case authenticationFailed
    case decoding(Error)
    case missingCredentials

    var errorDescription: String? {
        switch self {
        case .invalidURL:
            return "The IPTV server URL looks invalid."
        case .invalidResponse:
            return "The server returned an unexpected response."
        case .httpStatus(let code):
            return "Server error (HTTP \(code))."
        case .authenticationFailed:
            return "Login failed. Check your link, username, and password."
        case .decoding:
            return "Could not read data from your IPTV provider."
        case .missingCredentials:
            return "Add your IPTV credentials to continue."
        }
    }
}
