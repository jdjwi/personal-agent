import Foundation
import HealthKit

/// 아이폰 '건강' 앱(애플워치 기록 포함)을 읽어서 에이전트의 전용 주소로 보낸다.
///
/// 보내는 모양은 에이전트 서버가 이미 아는 형식(Health Auto Export v2 JSON)과 같다:
///   {"data":{"metrics":[{"name":"step_count","units":"count","data":[{"date":"2026-12-05 09:00:00 +0900","qty":812}]}],"workouts":[...]}}
/// - 걸음·칼로리처럼 더하는 값은 HealthKit 이 시간별로 합친 값(아이폰·워치 중복 제거됨)
/// - 심박처럼 재는 값은 시간별 평균·최저·최고
/// - 수면은 구간 하나하나(코어·깊은·렘·깸), 운동은 한 건씩
/// 서버는 같은 시각 값을 덮어쓰므로, 겹치게 여러 번 보내도 두 번 세지 않는다.
struct QuantitySpec {
    let id: HKQuantityTypeIdentifier
    let name: String
    let unit: HKUnit
    let unitName: String
    let cumulative: Bool
    var scale: Double = 1
}

enum SyncError: LocalizedError {
    case noAddress, notAvailable, locked, server(Int, String), network(String)
    var errorDescription: String? {
        switch self {
        case .noAddress: return "아직 에이전트 주소가 없어요"
        case .notAvailable: return "이 기기에서는 건강 데이터를 쓸 수 없어요"
        case .locked: return "아이폰이 잠겨 있어 건강 데이터를 읽을 수 없어요. 잠금을 풀면 다시 보내요"
        case let .server(code, msg): return code == 404 ? "주소가 바뀌었거나 끊겼어요. 보드에서 다시 연결해 주세요" : "에이전트가 거절했어요 (\(code)) \(msg)"
        case let .network(msg): return "에이전트에 닿지 않아요: \(msg)"
        }
    }
}

struct SyncResult: Codable {
    var at: Date
    var records: Int
    var kinds: [String]
}

final class HealthSync: @unchecked Sendable {
    static let shared = HealthSync()
    let store = HKHealthStore()

    static let quantities: [QuantitySpec] = [
            .init(id: .stepCount, name: "step_count", unit: .count(), unitName: "count", cumulative: true),
            .init(id: .activeEnergyBurned, name: "active_energy", unit: .kilocalorie(), unitName: "kcal", cumulative: true),
            .init(id: .basalEnergyBurned, name: "basal_energy_burned", unit: .kilocalorie(), unitName: "kcal", cumulative: true),
            .init(id: .appleExerciseTime, name: "apple_exercise_time", unit: .minute(), unitName: "min", cumulative: true),
            .init(id: .distanceWalkingRunning, name: "walking_running_distance", unit: .meterUnit(with: .kilo), unitName: "km", cumulative: true),
            .init(id: .flightsClimbed, name: "flights_climbed", unit: .count(), unitName: "count", cumulative: true),
            .init(id: .timeInDaylight, name: "time_in_daylight", unit: .minute(), unitName: "min", cumulative: true),
            .init(id: .heartRate, name: "heart_rate", unit: .count().unitDivided(by: .minute()), unitName: "count/min", cumulative: false),
            .init(id: .restingHeartRate, name: "resting_heart_rate", unit: .count().unitDivided(by: .minute()), unitName: "count/min", cumulative: false),
            .init(id: .walkingHeartRateAverage, name: "walking_heart_rate_average", unit: .count().unitDivided(by: .minute()), unitName: "count/min", cumulative: false),
            .init(id: .heartRateVariabilitySDNN, name: "heart_rate_variability", unit: .secondUnit(with: .milli), unitName: "ms", cumulative: false),
            .init(id: .oxygenSaturation, name: "blood_oxygen_saturation", unit: .percent(), unitName: "%", cumulative: false, scale: 100),
            .init(id: .respiratoryRate, name: "respiratory_rate", unit: .count().unitDivided(by: .minute()), unitName: "count/min", cumulative: false),
            .init(id: .appleSleepingWristTemperature, name: "apple_sleeping_wrist_temperature", unit: .degreeCelsius(), unitName: "degC", cumulative: false),
            .init(id: .vo2Max, name: "vo2_max", unit: HKUnit(from: "ml/kg*min"), unitName: "ml/(kg*min)", cumulative: false),
        .init(id: .bodyMass, name: "weight_body_mass", unit: .gramUnit(with: .kilo), unitName: "kg", cumulative: false),
    ]

    var readTypes: Set<HKObjectType> {
        var s = Set<HKObjectType>(Self.quantities.map { HKQuantityType($0.id) })
        s.insert(HKCategoryType(.sleepAnalysis))
        s.insert(HKObjectType.workoutType())
        return s
    }

    /// 새 기록이 생기면 아이폰이 앱을 깨워 주는 항목 (자주 바뀌는 것 위주)
    var wakeTypes: [HKSampleType] {
        [HKQuantityType(.stepCount), HKQuantityType(.heartRate), HKQuantityType(.restingHeartRate), HKQuantityType(.heartRateVariabilitySDNN), HKCategoryType(.sleepAnalysis), HKObjectType.workoutType()]
    }

    func requestAccess() async throws {
        guard HKHealthStore.isHealthDataAvailable() else { throw SyncError.notAvailable }
        #if DEBUG
        try await store.requestAuthorization(toShare: TestSeed.enabled ? TestSeed.shareTypes : [], read: readTypes)
        #else
        try await store.requestAuthorization(toShare: [], read: readTypes)
        #endif
    }

    // MARK: 자동으로 보내기

    private var observing = false

    /// 앱이 켜질 때마다(백그라운드로 깨워졌을 때 포함) 불러야 함
    func startObserving() {
        guard HKHealthStore.isHealthDataAvailable(), Settings.address != nil, !observing else { return }
        observing = true
        for type in wakeTypes {
            store.enableBackgroundDelivery(for: type, frequency: .hourly) { _, _ in }
            let q = HKObserverQuery(sampleType: type, predicate: nil) { _, done, error in
                guard error == nil else { return done() }
                Task {
                    _ = try? await SyncRunner.shared.run(reason: .background)
                    done()
                }
            }
            store.execute(q)
        }
    }

    // MARK: 모으기

    static let dateFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = Calendar(identifier: .gregorian)
        f.dateFormat = "yyyy-MM-dd HH:mm:ss Z"
        return f
    }()
    private func fmt(_ d: Date) -> String { Self.dateFormatter.string(from: d) }

    /// from~to 의 기록을 서버 형식으로
    func collect(from start: Date, to end: Date) async throws -> (body: [String: Any], records: Int, kinds: [String]) {
        var metrics: [[String: Any]] = []
        var records = 0
        var kinds: [String] = []
        for spec in Self.quantities {
            do {
                let rows = try await hourly(spec, from: start, to: end)
                guard !rows.isEmpty else { continue }
                metrics.append(["name": spec.name, "units": spec.unitName, "data": rows])
                records += rows.count
                kinds.append(spec.name)
            } catch let e as HKError where e.code == .errorDatabaseInaccessible {
                throw SyncError.locked
            } catch {
                continue // 권한이 없는 항목 등은 건너뜀
            }
        }
        let sleep = try await sleepSegments(from: start, to: end)
        if !sleep.isEmpty {
            metrics.append(["name": "sleep_analysis", "units": "hr", "data": sleep])
            records += sleep.count
            kinds.append("sleep_analysis")
        }
        let workouts = try await workouts(from: start, to: end)
        if !workouts.isEmpty {
            records += workouts.count
            kinds.append("workouts")
        }
        let body: [String: Any] = ["data": ["metrics": metrics, "workouts": workouts], "client": "healthlink-ios/1"]
        return (body, records, kinds)
    }

    private func hourly(_ spec: QuantitySpec, from start: Date, to end: Date) async throws -> [[String: Any]] {
        let type = HKQuantityType(spec.id)
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end, options: [])
        let options: HKStatisticsOptions = spec.cumulative ? .cumulativeSum : [.discreteAverage, .discreteMin, .discreteMax]
        let anchor = Calendar.current.startOfDay(for: start)
        return try await withCheckedThrowingContinuation { cont in
            let q = HKStatisticsCollectionQuery(quantityType: type, quantitySamplePredicate: predicate, options: options, anchorDate: anchor, intervalComponents: DateComponents(hour: 1))
            q.initialResultsHandler = { _, collection, error in
                if let error {
                    // 기록이 하나도 없는 항목은 오류가 아니라 빈 결과
                    if let e = error as? HKError, e.code == .errorNoData { return cont.resume(returning: []) }
                    return cont.resume(throwing: error)
                }
                var rows: [[String: Any]] = []
                collection?.enumerateStatistics(from: start, to: end) { s, _ in
                    if spec.cumulative {
                        guard let v = s.sumQuantity()?.doubleValue(for: spec.unit) else { return }
                        rows.append(["date": self.fmt(s.startDate), "qty": round3(v * spec.scale)])
                    } else {
                        guard let avg = s.averageQuantity()?.doubleValue(for: spec.unit) else { return }
                        var r: [String: Any] = ["date": self.fmt(s.startDate), "qty": round3(avg * spec.scale)]
                        if let lo = s.minimumQuantity()?.doubleValue(for: spec.unit) { r["Min"] = round3(lo * spec.scale) }
                        if let hi = s.maximumQuantity()?.doubleValue(for: spec.unit) { r["Max"] = round3(hi * spec.scale) }
                        rows.append(r)
                    }
                }
                cont.resume(returning: rows)
            }
            store.execute(q)
        }
    }

    private func samples(_ type: HKSampleType, from start: Date, to end: Date) async throws -> [HKSample] {
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end, options: [])
        let sort = [NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)]
        return try await withCheckedThrowingContinuation { cont in
            let q = HKSampleQuery(sampleType: type, predicate: predicate, limit: HKObjectQueryNoLimit, sortDescriptors: sort) { _, samples, error in
                if let error {
                    if let e = error as? HKError, e.code == .errorDatabaseInaccessible { return cont.resume(throwing: SyncError.locked) }
                    return cont.resume(returning: [])
                }
                cont.resume(returning: samples ?? [])
            }
            store.execute(q)
        }
    }

    private func sleepSegments(from start: Date, to end: Date) async throws -> [[String: Any]] {
        let list = try await samples(HKCategoryType(.sleepAnalysis), from: start, to: end)
        return list.compactMap { s -> [String: Any]? in
            guard let c = s as? HKCategorySample, let stage = HKCategoryValueSleepAnalysis(rawValue: c.value) else { return nil }
            let value: String
            switch stage {
            case .inBed: value = "In Bed"
            case .awake: value = "Awake"
            case .asleepCore: value = "Core"
            case .asleepDeep: value = "Deep"
            case .asleepREM: value = "REM"
            default: value = "Asleep"
            }
            // 서버는 워치 기록이 있으면 워치 것만 셈 → 기기 종류(Watch7,1 등)를 우선 보냄
            let source = c.sourceRevision.productType ?? c.sourceRevision.source.name
            return ["startDate": fmt(c.startDate), "endDate": fmt(c.endDate), "value": value, "qty": round3(c.endDate.timeIntervalSince(c.startDate) / 3600), "source": source]
        }
    }

    private func workouts(from start: Date, to end: Date) async throws -> [[String: Any]] {
        let list = try await samples(HKObjectType.workoutType(), from: start, to: end)
        return list.compactMap { s -> [String: Any]? in
            guard let w = s as? HKWorkout else { return nil }
            var r: [String: Any] = ["id": w.uuid.uuidString, "name": workoutName(w.workoutActivityType), "start": fmt(w.startDate), "end": fmt(w.endDate), "duration": round3(w.duration)]
            if let kcal = w.statistics(for: HKQuantityType(.activeEnergyBurned))?.sumQuantity()?.doubleValue(for: .kilocalorie()) {
                r["activeEnergyBurned"] = ["qty": round3(kcal), "units": "kcal"]
            }
            for id in [HKQuantityTypeIdentifier.distanceWalkingRunning, .distanceCycling, .distanceSwimming] {
                if let km = w.statistics(for: HKQuantityType(id))?.sumQuantity()?.doubleValue(for: .meterUnit(with: .kilo)), km > 0 {
                    r["distance"] = ["qty": round3(km), "units": "km"]
                    break
                }
            }
            if let hr = w.statistics(for: HKQuantityType(.heartRate)) {
                let bpm = HKUnit.count().unitDivided(by: .minute())
                var h: [String: Any] = [:]
                if let v = hr.averageQuantity()?.doubleValue(for: bpm) { h["avg"] = ["qty": v.rounded(), "units": "bpm"] }
                if let v = hr.maximumQuantity()?.doubleValue(for: bpm) { h["max"] = ["qty": v.rounded(), "units": "bpm"] }
                if let v = hr.minimumQuantity()?.doubleValue(for: bpm) { h["min"] = ["qty": v.rounded(), "units": "bpm"] }
                if !h.isEmpty { r["heartRate"] = h }
            }
            return r
        }
    }

    // MARK: 보내기

    func send(_ body: [String: Any], to url: URL) async throws -> Int {
        var req = URLRequest(url: url, timeoutInterval: 60)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "content-type")
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        do {
            let (data, res) = try await URLSession.shared.data(for: req)
            let code = (res as? HTTPURLResponse)?.statusCode ?? 0
            guard code == 200 else {
                let msg = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String ?? ""
                throw SyncError.server(code, msg)
            }
            return code
        } catch let e as SyncError {
            throw e
        } catch {
            throw SyncError.network(error.localizedDescription)
        }
    }
}

private func round3(_ v: Double) -> Double { (v * 1000).rounded() / 1000 }

/// 운동 이름 (한국어, 자주 쓰는 것만)
func workoutName(_ t: HKWorkoutActivityType) -> String {
    switch t {
    case .running: return "달리기"
    case .walking: return "걷기"
    case .cycling: return "자전거"
    case .swimming: return "수영"
    case .hiking: return "하이킹"
    case .yoga: return "요가"
    case .traditionalStrengthTraining, .functionalStrengthTraining: return "근력 운동"
    case .highIntensityIntervalTraining: return "인터벌(HIIT)"
    case .elliptical: return "일립티컬"
    case .rowing: return "로잉"
    case .stairClimbing, .stairs: return "계단 오르기"
    case .pilates: return "필라테스"
    case .dance, .cardioDance, .socialDance: return "댄스"
    case .soccer: return "축구"
    case .basketball: return "농구"
    case .tennis: return "테니스"
    case .badminton: return "배드민턴"
    case .golf: return "골프"
    case .climbing: return "클라이밍"
    case .coreTraining: return "코어 운동"
    case .mixedCardio: return "유산소"
    case .cooldown: return "쿨다운"
    case .mindAndBody: return "마음과 몸"
    default: return "운동"
    }
}

/// 한 번에 하나만 보내고, 너무 자주 보내지 않음
actor SyncRunner {
    static let shared = SyncRunner()
    enum Reason { case manual, foreground, background, first }
    private var running = false

    func run(reason: Reason) async throws -> SyncResult? {
        guard let url = Settings.address else { throw SyncError.noAddress }
        if running { return nil }
        let now = Date()
        if reason != .manual && reason != .first, let last = Settings.lastResult?.at, now.timeIntervalSince(last) < 20 * 60 { return nil }
        running = true
        defer { running = false }
        let cal = Calendar.current
        // 처음엔 30일 치, 그다음엔 마지막으로 보낸 날 이틀 전부터 (워치가 늦게 넘긴 기록까지)
        let start: Date
        if reason == .first || Settings.lastResult == nil {
            start = cal.date(byAdding: .day, value: -30, to: cal.startOfDay(for: now))!
        } else {
            start = cal.date(byAdding: .day, value: -2, to: cal.startOfDay(for: Settings.lastResult!.at))!
        }
        do {
            let (body, records, kinds) = try await HealthSync.shared.collect(from: start, to: now)
            _ = try await HealthSync.shared.send(body, to: url)
            let r = SyncResult(at: now, records: records, kinds: kinds)
            Settings.lastResult = r
            Settings.lastError = nil
            return r
        } catch {
            Settings.lastError = error.localizedDescription
            throw error
        }
    }
}
