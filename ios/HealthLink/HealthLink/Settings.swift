import Foundation

/// 앱 설정 (에이전트 주소, 마지막으로 보낸 결과). 기기 안에만 저장.
enum Settings {
    private static let d = UserDefaults.standard

    /// 에이전트의 내 전용 주소 (https://…/health-data/<토큰>)
    static var address: URL? {
        get { d.string(forKey: "address").flatMap(URL.init(string:)) }
        set { d.set(newValue?.absoluteString, forKey: "address") }
    }

    static var accessAsked: Bool {
        get { d.bool(forKey: "accessAsked") }
        set { d.set(newValue, forKey: "accessAsked") }
    }

    static var lastResult: SyncResult? {
        get { d.data(forKey: "lastResult").flatMap { try? JSONDecoder().decode(SyncResult.self, from: $0) } }
        set { d.set(newValue.flatMap { try? JSONEncoder().encode($0) }, forKey: "lastResult") }
    }

    static var lastError: String? {
        get { d.string(forKey: "lastError") }
        set { d.set(newValue, forKey: "lastError") }
    }

    static func reset() {
        for k in ["address", "accessAsked", "lastResult", "lastError"] { d.removeObject(forKey: k) }
    }

    /// 보드가 주는 연결 링크(healthlink://connect?u=…) 나 복사한 주소에서 에이전트 주소 꺼내기
    static func parse(_ raw: String) -> URL? {
        var text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if let link = URL(string: text), link.scheme == "healthlink",
           let u = URLComponents(url: link, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "u" })?.value {
            text = u
        }
        guard let url = URL(string: text), url.scheme == "https", url.host != nil,
              url.path.range(of: #"^/health-data/[A-Za-z0-9_-]{20,64}$"#, options: .regularExpression) != nil
        else { return nil }
        return url
    }
}
