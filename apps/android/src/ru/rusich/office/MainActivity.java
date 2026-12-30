package ru.rusich.office;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebResourceError;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

public final class MainActivity extends Activity {
    public interface PushProvider {
        default String provider() { return "rustore"; }
        void requestToken(java.util.function.Consumer<String> reply);
        void setLinked(boolean linked);
        boolean isLinked();
    }

    private Uri site = Uri.parse("https://ilya20012026.github.io/jewelry/");
    private Uri origin;
    private static final String CHANNEL = "rusich-chats";
    private static final int PICK_FILE = 31, MEDIA = 32, NOTIFICATIONS = 33;
    private WebView web;
    private WebMessagePort port;
    private ValueCallback<Uri[]> files;
    private PermissionRequest media;
    private String pendingChat;
    private boolean foreground;
    private boolean bundledWorkspace;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        try {
            Bundle metadata = getPackageManager().getApplicationInfo(getPackageName(), PackageManager.GET_META_DATA).metaData;
            if (metadata != null && metadata.containsKey("ru.rusich.office.test_site")) {
                site = Uri.parse(metadata.getString("ru.rusich.office.test_site"));
                bundledWorkspace = metadata.getBoolean("ru.rusich.office.bundled_workspace");
            }
        } catch (PackageManager.NameNotFoundException error) {
            throw new IllegalStateException("Cannot read app configuration", error);
        }
        origin = new Uri.Builder().scheme(site.getScheme()).authority(site.getAuthority()).build();
        NotificationManager notifications = getSystemService(NotificationManager.class);
        notifications.createNotificationChannel(new NotificationChannel(CHANNEL, "Рабочие чаты", NotificationManager.IMPORTANCE_DEFAULT));
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(22, 23, 28));
        web.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets edges = insets.getInsets(android.view.WindowInsets.Type.systemBars()
                    | android.view.WindowInsets.Type.displayCutout() | android.view.WindowInsets.Type.ime());
                view.setPadding(edges.left, edges.top, edges.right, edges.bottom);
            } else {
                view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            }
            return insets;
        });
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setSupportMultipleWindows(false);
        web.getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (!bundledWorkspace || !inScope(request.getUrl())) return null;
                return workspaceAsset(request.getUrl());
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame() || inScope(request.getUrl())) return false;
                if (request.hasGesture() && "https".equals(request.getUrl().getScheme())) openBrowser(request.getUrl());
                return true;
            }
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) { closePort(); }
            @Override public void onPageFinished(WebView view, String url) {
                if (inScope(Uri.parse(url))) connect();
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) showStartupError("Не удалось открыть РУСИЧЪ. Проверьте подключение и повторите.");
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (!inScope(Uri.parse(view.getUrl()))) return false;
                if (files != null) files.onReceiveValue(null);
                files = callback;
                try { startActivityForResult(params.createIntent(), PICK_FILE); }
                catch (RuntimeException error) { files.onReceiveValue(null); files = null; }
                return true;
            }
            @Override public void onPermissionRequest(PermissionRequest request) {
                runOnUiThread(() -> askMedia(request));
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                if (media == request) media = null;
            }
        });
        setContentView(web);
        readIntent(getIntent());
        if (bundledWorkspace || state == null || web.restoreState(state) == null) openWorkspace();
    }

    private void openWorkspace() {
        if (!bundledWorkspace) {
            web.loadUrl(site.toString());
            return;
        }
        try (java.io.InputStream input = getAssets().open("workspace/index.html");
             java.io.ByteArrayOutputStream html = new java.io.ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = input.read(buffer)) != -1) html.write(buffer, 0, count);
            web.loadDataWithBaseURL(site.toString(), html.toString("UTF-8"), "text/html", "UTF-8", site.toString());
        } catch (java.io.IOException error) {
            showStartupError("Не удалось прочитать встроенный интерфейс РУСИЧЪ.");
        }
    }

    private void showStartupError(String message) {
        android.widget.LinearLayout panel = new android.widget.LinearLayout(this);
        panel.setOrientation(android.widget.LinearLayout.VERTICAL);
        panel.setGravity(android.view.Gravity.CENTER);
        int padding = Math.round(24 * getResources().getDisplayMetrics().density);
        panel.setPadding(padding, padding, padding, padding);
        android.widget.TextView status = new android.widget.TextView(this);
        status.setText(message);
        panel.addView(status);
        android.widget.Button retry = new android.widget.Button(this);
        retry.setText("Повторить");
        retry.setOnClickListener(view -> {
            setContentView(web);
            openWorkspace();
        });
        panel.addView(retry);
        setContentView(panel);
    }

    private WebResourceResponse workspaceAsset(Uri target) {
        String path = target.getPath().substring(site.getPath().length());
        if (path.isEmpty()) path = "index.html";
        if (!path.matches("[A-Za-z0-9_./-]+") || path.startsWith("/") || path.contains("..")) {
            return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                java.util.Collections.emptyMap(), null);
        }
        String mime = android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(
            android.webkit.MimeTypeMap.getFileExtensionFromUrl(path));
        if (path.endsWith(".js")) mime = "application/javascript";
        try {
            return new WebResourceResponse(mime == null ? "application/octet-stream" : mime, "UTF-8",
                getAssets().open("workspace/" + path));
        } catch (java.io.IOException error) {
            return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                java.util.Collections.emptyMap(), null);
        }
    }

    private boolean inScope(Uri uri) {
        return uri != null && "https".equals(uri.getScheme()) && origin.getHost().equals(uri.getHost())
            && (uri.getPort() == -1 || uri.getPort() == 443) && uri.getUserInfo() == null
            && uri.getPath() != null && uri.getPath().startsWith(site.getPath());
    }

    private void connect() {
        closePort();
        WebMessagePort[] pair = web.createWebMessageChannel();
        port = pair[0];
        port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort endpoint, WebMessage message) {
                if (endpoint != port || !inScope(Uri.parse(web.getUrl()))) return;
                String value = message.getData();
                if ("ready".equals(value)) {
                    if (getApplication() instanceof PushProvider) {
                        port.postMessage(new WebMessage("native-push:" + ((PushProvider) getApplication()).provider()));
                    }
                    sendNotificationState(); sendPendingChat();
                }
                else if ("request-notifications".equals(value) && foreground) requestNotificationAccess();
                else if ("test-notification".equals(value) && foreground) showNotification(null);
                else if ("native-push-register".equals(value) && foreground) requestPushToken();
                else if ("native-push-linked".equals(value) || "native-push-unlink".equals(value)) {
                    if (getApplication() instanceof PushProvider)
                        ((PushProvider) getApplication()).setLinked("native-push-linked".equals(value));
                }
                else if (validRoute(value) && !foreground &&
                    (!(getApplication() instanceof PushProvider) || !((PushProvider) getApplication()).isLinked())) showNotification(value);
            }
        });
        // Pass a port only to the Rusich origin. Other frames receive no native bridge.
        web.postWebMessage(new WebMessage("rusich-android", new WebMessagePort[]{pair[1]}), origin);
    }

    private void requestPushToken() {
        if (!(getApplication() instanceof PushProvider)) return;
        if (!getSystemService(NotificationManager.class).areNotificationsEnabled()) { sendNotificationState(); return; }
        final WebMessagePort endpoint = port;
        ((PushProvider) getApplication()).requestToken(token -> runOnUiThread(() -> {
            if (endpoint != port || port == null || !inScope(Uri.parse(web.getUrl()))) return;
            if (token == null) { endpoint.postMessage(new WebMessage("native-push-unavailable")); return; }
            String device = getPreferences(MODE_PRIVATE).getString("rustore-device", "");
            if (device.isEmpty()) {
                device = java.util.UUID.randomUUID().toString();
                getPreferences(MODE_PRIVATE).edit().putString("rustore-device", device).apply();
            }
            endpoint.postMessage(new WebMessage("native-push-device:" + device + ":" + token));
        }));
    }

    private void requestNotificationAccess() {
        boolean prompted = getPreferences(MODE_PRIVATE).getBoolean("asked-notifications", false);
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED &&
            (!prompted || shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS))) {
            getPreferences(MODE_PRIVATE).edit().putBoolean("asked-notifications", true).apply();
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATIONS);
        } else {
            Intent settings = new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getPackageName());
            startActivity(settings);
        }
    }

    private void sendNotificationState() {
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (port != null) port.postMessage(new WebMessage(manager.areNotificationsEnabled() ? "notifications-granted" : "notifications-denied"));
    }

    static boolean validRoute(String value) {
        return value != null && value.length() <= 112 &&
            value.matches("(chat|task|board|batch|supply|calendar|assistant):[A-Za-z0-9_:\\-]{1,100}");
    }

    private void showNotification(String chat) { postNotification(this, chat, chat == null); }

    static void postNotification(android.content.Context context, String route, boolean test) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Рабочие чаты", NotificationManager.IMPORTANCE_DEFAULT));
        if (!manager.areNotificationsEnabled()) return;
        if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        Intent launch = new Intent(context, MainActivity.class);
        if (validRoute(route)) launch.setAction("ru.rusich.office.CHAT")
            .setData(Uri.parse("rusich://route/" + Uri.encode(route)));
        PendingIntent open = PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification notification = new Notification.Builder(context, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_dialog_email).setContentTitle("РУСИЧЪ")
            .setContentText(test ? "Тестовое уведомление приложения" : "Новое событие в РУСИЧЪ").setContentIntent(open)
            .setVisibility(Notification.VISIBILITY_PRIVATE).setAutoCancel(true).build();
        manager.notify(route == null ? "rusich-test" : route, 1, notification);
    }

    private void askMedia(PermissionRequest request) {
        Uri origin = request.getOrigin();
        if (!"https".equals(origin.getScheme()) || !this.origin.getHost().equals(origin.getHost()) ||
            (origin.getPort() != -1 && origin.getPort() != 443) || !foreground) { request.deny(); return; }
        java.util.Set<String> toAsk = new java.util.LinkedHashSet<>();
        for (String resource : request.getResources()) {
            String permission;
            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) permission = Manifest.permission.CAMERA;
            else if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) permission = Manifest.permission.RECORD_AUDIO;
            else { request.deny(); return; }
            if (checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) toAsk.add(permission);
        }
        if (toAsk.isEmpty()) { request.grant(request.getResources()); return; }
        if (media != null) { request.deny(); return; }
        media = request;
        requestPermissions(toAsk.toArray(new String[0]), MEDIA);
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == NOTIFICATIONS) sendNotificationState();
        if (code == MEDIA && media != null) {
            PermissionRequest request = media;
            media = null;
            if (results.length == 0) { request.deny(); return; }
            for (int result : results) if (result != PackageManager.PERMISSION_GRANTED) { request.deny(); return; }
            if (inScope(Uri.parse(web.getUrl()))) request.grant(request.getResources());
            else request.deny();
        }
    }

    @Override protected void onActivityResult(int code, int result, Intent intent) {
        super.onActivityResult(code, result, intent);
        if (code == PICK_FILE && files != null) {
            files.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, intent));
            files = null;
        }
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        readIntent(intent);
        sendPendingChat();
    }

    private void readIntent(Intent intent) {
        Uri uri = intent.getData();
        if ("ru.rusich.office.CHAT".equals(intent.getAction()) && intent.getComponent() != null &&
            MainActivity.class.getName().equals(intent.getComponent().getClassName()) && uri != null && "route".equals(uri.getHost())) {
            String route = uri.getLastPathSegment();
            if (validRoute(route)) pendingChat = route;
        }
    }

    private void sendPendingChat() {
        if (port != null && pendingChat != null) {
            port.postMessage(new WebMessage(pendingChat));
            pendingChat = null;
        }
    }

    private void openBrowser(Uri uri) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
        catch (RuntimeException error) { Toast.makeText(this, "Не удалось открыть ссылку", Toast.LENGTH_SHORT).show(); }
    }

    private void closePort() {
        if (port != null) { port.close(); port = null; }
        if (media != null) { media.deny(); media = null; }
    }

    @Override protected void onResume() { super.onResume(); foreground = true; sendNotificationState(); }
    @Override protected void onPause() { foreground = false; super.onPause(); }
    @Override protected void onSaveInstanceState(Bundle state) { web.saveState(state); super.onSaveInstanceState(state); }
    @Override public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else moveTaskToBack(true);
    }
    @Override protected void onDestroy() {
        closePort();
        if (files != null) files.onReceiveValue(null);
        web.destroy();
        super.onDestroy();
    }
}
