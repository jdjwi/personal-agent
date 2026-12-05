import SwiftUI
#if os(iOS)
import BackgroundTasks
#endif

let refreshTaskId = "dev.personalagent.healthlink.refresh"

@main
struct HealthLinkApp: App {
    @Environment(\.scenePhase) private var phase
    @StateObject private var model = AppModel()

    init() {
        #if DEBUG
        NSSetUncaughtExceptionHandler { e in
            let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            try? "\(e.name.rawValue): \(e.reason ?? "")".write(to: dir.appendingPathComponent("crash.txt"), atomically: true, encoding: .utf8)
        }
        #endif
        // 백그라운드로 깨워졌을 때도 새 기록 알림을 받으려면 앱이 시작될 때마다 등록해야 함
        HealthSync.shared.startObserving()
    }

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environmentObject(model)
                .onOpenURL { model.connect(text: $0.absoluteString) }
        }
        .onChange(of: phase) { _, now in
            if now == .active { model.syncQuietly(.foreground) }
            #if os(iOS)
            if now == .background { scheduleRefresh() }
            #endif
        }
        #if os(iOS)
        // 기록 알림이 안 와도 한두 시간에 한 번은 아이폰이 깨워 줌 (정확한 시각은 아이폰이 정함)
        .backgroundTask(.appRefresh(refreshTaskId)) {
            scheduleRefresh()
            _ = try? await SyncRunner.shared.run(reason: .background)
        }
        #endif
    }
}

#if os(iOS)
func scheduleRefresh() {
    let req = BGAppRefreshTaskRequest(identifier: refreshTaskId)
    req.earliestBeginDate = Date(timeIntervalSinceNow: 60 * 60)
    try? BGTaskScheduler.shared.submit(req)
}
#endif

@MainActor
final class AppModel: ObservableObject {
    enum Step { case address, access, sending, done }
    @Published var step: Step
    @Published var busy = false
    @Published var message: String?
    @Published var last: SyncResult? = Settings.lastResult
    @Published var lastError: String? = Settings.lastError

    init() {
        #if DEBUG
        if let a = TestSeed.address, let url = Settings.parse(a) { Settings.reset(); Settings.address = url }
        #endif
        step = Settings.address == nil ? .address : !Settings.accessAsked ? .access : .done
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-autoAllow") { Task { await allow() } }
        #endif
    }

    func connect(text: String) {
        guard let url = Settings.parse(text) else {
            message = "에이전트 주소가 아니에요. 보드 '건강 데이터' 화면의 주소를 복사해 주세요."
            return
        }
        let changed = Settings.address != url
        Settings.address = url
        message = nil
        if changed { Settings.lastResult = nil; last = nil }
        step = Settings.accessAsked ? .sending : .access
        if step == .sending { Task { await first() } }
    }

    func allow() async {
        busy = true
        defer { busy = false }
        do {
            try await HealthSync.shared.requestAccess()
            Settings.accessAsked = true
            #if DEBUG
            if TestSeed.enabled { try await TestSeed.seed(HealthSync.shared.store) }
            #endif
            HealthSync.shared.startObserving()
            step = .sending
            await first()
        } catch {
            message = error.localizedDescription
        }
    }

    /// 처음 연결: 지난 30일 치를 한 번에
    func first() async {
        busy = true
        defer { busy = false }
        do {
            last = try await SyncRunner.shared.run(reason: .first) ?? last
            lastError = nil
            step = .done
            #if os(iOS)
            scheduleRefresh()
            #endif
        } catch {
            lastError = error.localizedDescription
            step = .done
        }
    }

    func syncNow() async {
        busy = true
        defer { busy = false }
        do {
            last = try await SyncRunner.shared.run(reason: .manual) ?? last
            lastError = nil
        } catch {
            lastError = error.localizedDescription
        }
    }

    func syncQuietly(_ reason: SyncRunner.Reason) {
        guard step == .done else { return }
        Task {
            if let r = try? await SyncRunner.shared.run(reason: reason) { last = r }
            lastError = Settings.lastError
        }
    }

    func disconnect() {
        Settings.reset()
        last = nil
        lastError = nil
        step = .address
    }
}
