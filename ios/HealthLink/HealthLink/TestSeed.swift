#if DEBUG
import Foundation
import HealthKit

/// 시뮬레이터 시험용 (디버그 빌드에서만): 실행 인자 -seedHealth 면 지난 14일 가짜 기록을 건강 앱에 넣는다.
enum TestSeed {
    static var enabled: Bool { ProcessInfo.processInfo.arguments.contains("-seedHealth") }

    /// 실행 인자 -address <주소> 로 연결 단계를 건너뜀
    static var address: String? {
        let a = ProcessInfo.processInfo.arguments
        guard let i = a.firstIndex(of: "-address"), i + 1 < a.count else { return nil }
        return a[i + 1]
    }

    static var shareTypes: Set<HKSampleType> {
        [HKQuantityType(.stepCount), HKQuantityType(.heartRate), HKQuantityType(.restingHeartRate), HKQuantityType(.heartRateVariabilitySDNN), HKQuantityType(.activeEnergyBurned), HKCategoryType(.sleepAnalysis), HKObjectType.workoutType()]
    }

    static func seed(_ store: HKHealthStore) async throws {
        let cal = Calendar.current
        let today = cal.startOfDay(for: Date())
        let bpm = HKUnit.count().unitDivided(by: .minute())
        var samples: [HKSample] = []
        for d in 1...14 {
            let day = cal.date(byAdding: .day, value: -d, to: today)!
            for h in 8..<20 {
                let s = cal.date(byAdding: .hour, value: h, to: day)!
                samples.append(HKQuantitySample(type: HKQuantityType(.stepCount), quantity: HKQuantity(unit: .count(), doubleValue: Double(600 + (d * 37 + h * 11) % 200)), start: s, end: s.addingTimeInterval(3000)))
                samples.append(HKQuantitySample(type: HKQuantityType(.heartRate), quantity: HKQuantity(unit: bpm, doubleValue: Double(65 + (h * 7) % 30)), start: s, end: s))
            }
            samples.append(HKQuantitySample(type: HKQuantityType(.activeEnergyBurned), quantity: HKQuantity(unit: .kilocalorie(), doubleValue: 450), start: cal.date(byAdding: .hour, value: 12, to: day)!, end: cal.date(byAdding: .hour, value: 13, to: day)!))
            let morning = cal.date(byAdding: .hour, value: 7, to: day)!
            samples.append(HKQuantitySample(type: HKQuantityType(.restingHeartRate), quantity: HKQuantity(unit: bpm, doubleValue: Double(56 + d % 3)), start: morning, end: morning))
            samples.append(HKQuantitySample(type: HKQuantityType(.heartRateVariabilitySDNN), quantity: HKQuantity(unit: .secondUnit(with: .milli), doubleValue: Double(46 + d % 5)), start: morning, end: morning))
            // 전날 23:30 ~ 06:45 (코어 2h · 깊은 1h · 깸 15분 · 렘 4h)
            let bed = cal.date(byAdding: .minute, value: -30, to: day)!
            var t = bed
            for (stage, mins) in [(HKCategoryValueSleepAnalysis.asleepCore, 120), (.asleepDeep, 60), (.awake, 15), (.asleepREM, 240)] {
                let e = t.addingTimeInterval(Double(mins) * 60)
                samples.append(HKCategorySample(type: HKCategoryType(.sleepAnalysis), value: stage.rawValue, start: t, end: e))
                t = e
            }
        }
        let runStart = cal.date(byAdding: .hour, value: 7, to: cal.date(byAdding: .day, value: -2, to: today)!)!
        samples.append(HKWorkout(activityType: .running, start: runStart, end: runStart.addingTimeInterval(32 * 60)))
        try await store.save(samples)
    }
}
#endif
