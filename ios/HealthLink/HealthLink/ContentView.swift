import SwiftUI
#if os(iOS)
import UIKit
#endif

/// 화면은 세 단계뿐: ① 주소 연결 → ② 건강 데이터 허용 → ③ 알아서 보내는 중
struct ContentView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    switch model.step {
                    case .address: AddressStep()
                    case .access: AccessStep()
                    case .sending: SendingStep()
                    case .done: DoneStep()
                    }
                    if let m = model.message {
                        Text(m).font(.callout).foregroundStyle(.red)
                    }
                }
                .padding(24)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .navigationTitle("건강 연결")
        }
    }
}

private struct StepHeader: View {
    let n: Int
    let title: String
    let detail: String
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("\(n) / 2").font(.footnote.weight(.medium)).foregroundStyle(.secondary)
            Text(title).font(.title2.bold())
            Text(detail).foregroundStyle(.secondary)
        }
    }
}

private struct AddressStep: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        StepHeader(n: 1, title: "에이전트와 연결", detail: "애플워치 기록(수면·심박·걸음·운동)을 내 에이전트에게 보내서, 에이전트가 컨디션을 보고 답할 수 있게 해요.")
        VStack(alignment: .leading, spacing: 10) {
            Label("아이폰에서 보드를 열고 '건강 데이터' → '이 아이폰에 연결'을 누르면 바로 채워져요.", systemImage: "link")
            Text("또는 보드의 내 전용 주소를 복사한 뒤 아래 버튼을 누르세요.").foregroundStyle(.secondary)
        }
        .font(.callout)
        #if os(iOS)
        Button {
            model.connect(text: UIPasteboard.general.string ?? "")
        } label: {
            Text("복사한 주소 붙여넣기").frame(maxWidth: .infinity)
        }
        .buttonStyle(.borderedProminent)
        .controlSize(.large)
        #endif
    }
}

private struct AccessStep: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        StepHeader(n: 2, title: "건강 데이터 허용", detail: "다음 화면에서 '모두 선택' → 맨 아래 '허용', 마지막에 '최근 30일 및 향후 데이터' → '허용'을 누르면 돼요. 읽기만 하고, 건강 앱에 아무것도 쓰지 않아요.")
        VStack(alignment: .leading, spacing: 6) {
            Text("보내는 것").font(.headline)
            Text("수면 단계, 심박수·안정시 심박수·심박 변이, 걸음·활동 칼로리·운동 시간, 혈중 산소, 호흡수, 수면 중 손목 온도, 운동 기록")
                .foregroundStyle(.secondary)
        }
        .font(.callout)
        Button {
            Task { await model.allow() }
        } label: {
            Text(model.busy ? "기다리는 중…" : "허용하고 시작").frame(maxWidth: .infinity)
        }
        .buttonStyle(.borderedProminent)
        .controlSize(.large)
        .disabled(model.busy)
    }
}

private struct SendingStep: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ProgressView()
            Text("지난 30일 기록을 보내는 중…").font(.title3.bold())
            Text("처음 한 번만 조금 걸려요. 앱을 켜 둔 채로 기다려 주세요.").foregroundStyle(.secondary)
        }
    }
}

private struct DoneStep: View {
    @EnvironmentObject var model: AppModel
    @State private var confirmDisconnect = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label(model.lastError == nil ? "알아서 보내는 중" : "보내기 멈춤", systemImage: model.lastError == nil ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                .font(.title2.bold())
                .foregroundStyle(model.lastError == nil ? .green : .orange)
            if let last = model.last {
                Text("마지막으로 보낸 때: \(last.at.formatted(.relative(presentation: .named)))")
                Text("기록 \(last.records.formatted())개 · 항목 \(last.kinds.count)개").foregroundStyle(.secondary)
            } else {
                Text("아직 보낸 기록이 없어요.").foregroundStyle(.secondary)
            }
            if let err = model.lastError {
                Text(err).font(.callout).foregroundStyle(.orange)
            }
        }
        Text("앱을 닫아도 돼요. 새 기록이 생기면 아이폰이 앱을 깨워서 보내요 (잠금이 풀려 있을 때, 보통 한 시간 안). 앱을 열 때마다 바로 보내요.")
            .font(.callout)
            .foregroundStyle(.secondary)
        Button {
            Task { await model.syncNow() }
        } label: {
            Text(model.busy ? "보내는 중…" : "지금 보내기").frame(maxWidth: .infinity)
        }
        .buttonStyle(.bordered)
        .controlSize(.large)
        .disabled(model.busy)
        if let url = Settings.address {
            Text("연결된 에이전트: \(url.host ?? "")").font(.footnote).foregroundStyle(.secondary)
        }
        Button("연결 끊기", role: .destructive) { confirmDisconnect = true }
            .font(.callout)
            .confirmationDialog("이 아이폰에서 그만 보낼까요?", isPresented: $confirmDisconnect, titleVisibility: .visible) {
                Button("연결 끊기", role: .destructive) { model.disconnect() }
            } message: {
                Text("이미 보낸 기록은 보드 '건강 데이터'에서 지울 수 있어요.")
            }
    }
}
