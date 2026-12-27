import SwiftUI
import WebKit
import UserNotifications

#if os(macOS)
import AppKit
#else
import UIKit
#endif

@main
struct RusichApp: App {
    var body: some Scene {
        WindowGroup("РУСИЧЪ") {
            #if os(macOS)
            RusichView().frame(minWidth: 420, minHeight: 540)
            #else
            RusichView()
            #endif
        }
    }
}

#if os(macOS)
struct RusichView: NSViewRepresentable {
    func makeCoordinator() -> RusichBrowser { RusichBrowser() }
    func makeNSView(context: Context) -> WKWebView { context.coordinator.make() }
    func updateNSView(_ view: WKWebView, context: Context) {}
    static func dismantleNSView(_ view: WKWebView, coordinator: RusichBrowser) { coordinator.detach(view) }
}
#else
struct RusichView: UIViewRepresentable {
    func makeCoordinator() -> RusichBrowser { RusichBrowser() }
    func makeUIView(context: Context) -> WKWebView { context.coordinator.make() }
    func updateUIView(_ view: WKWebView, context: Context) {}
    static func dismantleUIView(_ view: WKWebView, coordinator: RusichBrowser) { coordinator.detach(view) }
}
#endif

final class RusichBrowser: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, UNUserNotificationCenterDelegate {
    private let appURL = URL(string: "https://ilya20012026.github.io/jewelry/")!
    private let bridge = "rusichApple"
    private weak var browser: WKWebView?
    private var pendingChat: String?

    func make() -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.userContentController.add(self, name: bridge)
        let view = WKWebView(frame: .zero, configuration: configuration)
        browser = view
        view.navigationDelegate = self
        view.uiDelegate = self
        view.allowsBackForwardNavigationGestures = true
        UNUserNotificationCenter.current().delegate = self
        view.load(URLRequest(url: appURL))
        return view
    }

    func detach(_ view: WKWebView) {
        view.configuration.userContentController.removeScriptMessageHandler(forName: bridge)
        view.navigationDelegate = nil
        view.uiDelegate = nil
        view.stopLoading()
    }

    private func allowed(_ url: URL?) -> Bool {
        guard let url else { return false }
        return url.scheme == "https" && url.host == appURL.host && (url.port == nil || url.port == 443)
            && url.user == nil && url.path.hasPrefix("/jewelry")
            && (url.path == "/jewelry" || url.path.hasPrefix("/jewelry/"))
    }

    private func external(_ url: URL?) {
        guard let url, url.scheme == "https", url.user == nil else { return }
        #if os(macOS)
        NSWorkspace.shared.open(url)
        #else
        UIApplication.shared.open(url)
        #endif
    }

    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.targetFrame?.isMainFrame == false || allowed(action.request.url) {
            decisionHandler(.allow)
            return
        }
        if action.navigationType == .linkActivated { external(action.request.url) }
        decisionHandler(.cancel)
    }

    func webView(_ view: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if allowed(action.request.url) { view.load(action.request) }
        else if action.navigationType == .linkActivated { external(action.request.url) }
        return nil
    }

    func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
        refreshPermission()
        sendPendingChat()
    }

    private var active: Bool {
        #if os(macOS)
        NSApplication.shared.isActive && browser?.window?.isVisible == true && browser?.window?.isMiniaturized == false
        #else
        UIApplication.shared.applicationState == .active
        #endif
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        let origin = message.frameInfo.securityOrigin
        guard message.name == bridge, message.frameInfo.isMainFrame, origin.protocol == "https",
              origin.host == appURL.host, (origin.port == 0 || origin.port == 443), allowed(browser?.url),
              let value = message.body as? String else { return }
        if value == "request-notifications", active {
            UNUserNotificationCenter.current().getNotificationSettings { settings in
                if settings.authorizationStatus == .notDetermined {
                    UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in
                        self.refreshPermission()
                    }
                } else {
                    self.refreshPermission()
                }
            }
        } else if value == "test-notification", active {
            present(chat: nil)
        } else if isChat(value), !active {
            present(chat: value)
        }
    }

    private func isChat(_ value: String) -> Bool {
        value.count <= 105 && value.range(of: #"^chat:[a-zA-Z0-9_:\-]{1,100}$"#, options: .regularExpression) != nil
    }

    private func refreshPermission() {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            let status = settings.authorizationStatus
            let value = status == .authorized || status == .provisional ? "notifications-granted" : "notifications-denied"
            DispatchQueue.main.async { self.send(value) }
        }
    }

    private func present(chat: String?) {
        let content = UNMutableNotificationContent()
        content.title = "РУСИЧЪ"
        content.body = chat == nil ? "Тестовое уведомление приложения" : "Новое сообщение в рабочем чате"
        if let chat { content.userInfo = ["chat": chat] }
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: chat ?? "rusich-test", content: content, trigger: nil))
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler callback: @escaping (UNNotificationPresentationOptions) -> Void) {
        callback([.banner, .list])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler callback: @escaping () -> Void) {
        DispatchQueue.main.async {
            if let chat = response.notification.request.content.userInfo["chat"] as? String, self.isChat(chat) {
                self.pendingChat = chat
                self.sendPendingChat()
            }
            callback()
        }
    }

    private func sendPendingChat() {
        if let chat = pendingChat, allowed(browser?.url) {
            send(chat)
            pendingChat = nil
        }
    }

    private func send(_ value: String) {
        guard allowed(browser?.url),
              let json = try? JSONSerialization.data(withJSONObject: [value]),
              let array = String(data: json, encoding: .utf8) else { return }
        browser?.evaluateJavaScript("window.RusichNative?.receiveApple(" + array + "[0])")
    }
}
