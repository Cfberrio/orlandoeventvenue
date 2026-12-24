package com.trellis.oev;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.Window;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import java.util.Collections;
import java.util.Set;
import org.json.JSONObject;

/**
 * OEV Ops on Android. The counterpart of ios/App/App/SceneDelegate.swift, copied from DR's
 * MainActivity (proven in Google Play). Contract with the page (src/lib/mobile/native-shell.ts):
 *
 * <ul>
 *   <li>Launch: the system splash (OEV blue + white mark) stays up until the page reports that a
 *       real route has rendered ("ready"), at most 6 s. Behind it the page starts blue
 *       ({@code <style id="oev-boot-canvas">}, removed by NativeRouteGuard).
 *   <li>Bars: Capacitor's SystemBars pads the web view clear of the status and navigation bars
 *       (the Android build has no viewport-fit=cover). The bands it leaves take the page's
 *       background, which the page reports in {@code chrome} messages.
 *   <li>{@code window.OEVNative.pushReady}: whether this build has a Firebase config. Without one
 *       the page never registers for push (registering would throw inside Firebase).
 * </ul>
 *
 * Page to shell messages arrive on {@code window.oevNative} (androidx.webkit web message
 * listener), which exists only for the app's own origin.
 */
public class MainActivity extends BridgeActivity {

    /** OEV blue: the splash background (values/colors.xml oev_blue). */
    private static final int BRAND_BLUE = 0xFF0284C7;

    /** Never leave the app behind the splash if the page fails to report in. */
    private static final long READY_TIMEOUT_MS = 6000;

    /** Notification channel for every OEV Ops push; FCM payloads name it too (_shared/fcm.ts). */
    static final String BOOKINGS_CHANNEL_ID = "bookings";

    private volatile boolean pageReady = false;
    private int chromeColor = BRAND_BLUE;
    private boolean chromeDarkIcons = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        splash.setKeepOnScreenCondition(() -> !pageReady);
        splash.setOnExitAnimationListener((provider) ->
            provider.getView().animate().alpha(0f).setDuration(300).withEndAction(provider::remove).start()
        );
        // Restored after Android killed the process: the old launch intent comes back, and a push
        // tap in it would open that booking again.
        if (savedInstanceState != null && getIntent() != null) getIntent().removeExtra("google.message_id");
        super.onCreate(savedInstanceState);
        new Handler(Looper.getMainLooper()).postDelayed(() -> pageReady = true, READY_TIMEOUT_MS);

        // Below Android 15 the window is not edge to edge by default; make every version behave
        // the same so SystemBars' padding (and the band colour below) applies everywhere.
        EdgeToEdge.enable(this);
        createBookingsChannel();

        if (getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        webView.setBackgroundColor(BRAND_BLUE);
        installPageScripts(webView);
        listenToPage(webView);
        // SystemBars queues its own initial style during super.onCreate; this runs after it.
        new Handler(Looper.getMainLooper()).post(this::applyChrome);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        // SystemBars resets the bar style and window background on configuration changes.
        super.onConfigurationChanged(newConfig);
        applyChrome();
    }

    /** Runs at document start on every page load, before any page script. */
    private void installPageScripts(WebView webView) {
        String script =
            "(function(){var s=document.createElement(\"style\");s.id=\"oev-boot-canvas\";" +
            "s.textContent=\"html,body{background-color:#0284c7}\";" +
            "(document.head||document.documentElement).appendChild(s);})();" +
            "window.OEVNative=Object.freeze({platform:\"android\",pushReady:" +
            hasFirebaseConfig() +
            "});";
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(webView, script, appOrigins());
        } else {
            // Old WebView: as early as this API allows.
            getBridge()
                .addWebViewListener(
                    new WebViewListener() {
                        @Override
                        public void onPageStarted(WebView view) {
                            view.evaluateJavascript(script, null);
                        }
                    }
                );
        }
    }

    private void listenToPage(WebView webView) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            // Without the channel the splash lifts on its timeout and the bands stay blue.
            return;
        }
        WebViewCompat.addWebMessageListener(webView, "oevNative", appOrigins(), (view, message, sourceOrigin, isMainFrame, replyProxy) -> {
            if (!isMainFrame) return;
            String data = message.getData();
            if (data == null) return;
            if ("ready".equals(data)) {
                pageReady = true;
                return;
            }
            try {
                JSONObject json = new JSONObject(data);
                if (!"chrome".equals(json.optString("type"))) return;
                chromeColor = Color.parseColor(json.getString("color"));
                chromeDarkIcons = json.optBoolean("darkIcons", false);
                applyChrome();
            } catch (Exception ignored) {
                // Not a message for us.
            }
        });
    }

    /** The origin the app's pages are served from (https://localhost, or the dev server). */
    private Set<String> appOrigins() {
        Uri uri = Uri.parse(getBridge().getLocalUrl());
        String origin = uri.getScheme() + "://" + uri.getHost() + (uri.getPort() != -1 ? ":" + uri.getPort() : "");
        return Collections.singleton(origin);
    }

    /** Band colour + icon tone around the page: status bar and navigation bar. */
    private void applyChrome() {
        Window window = getWindow();
        View decor = window.getDecorView();
        decor.setBackgroundColor(chromeColor);
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decor);
        controller.setAppearanceLightStatusBars(chromeDarkIcons);
        controller.setAppearanceLightNavigationBars(chromeDarkIcons);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            // No grey scrim over the 3-button navigation bar: the band is the page colour.
            window.setNavigationBarContrastEnforced(false);
        }
    }

    /** True when google-services.json was in the build (the Gradle plugin generates this). */
    private boolean hasFirebaseConfig() {
        return getResources().getIdentifier("google_app_id", "string", getPackageName()) != 0;
    }

    /** Idempotent: Android keeps the user's settings if the channel already exists. */
    private void createBookingsChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationChannel channel = new NotificationChannel(
            BOOKINGS_CHANNEL_ID,
            getString(R.string.push_channel_bookings),
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription(getString(R.string.push_channel_bookings_description));
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null) manager.createNotificationChannel(channel);
    }
}
