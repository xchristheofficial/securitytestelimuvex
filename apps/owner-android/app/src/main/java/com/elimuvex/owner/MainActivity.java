package com.elimuvex.owner;

import android.annotation.SuppressLint;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.activity.ComponentActivity;
import androidx.core.content.ContextCompat;

/**
 * Owner Control Centre Android app.
 *
 * Loads the Owner Control Centre PWA inside a WebView. The WebView uses the
 * system HTTPS stack — no embedded credentials, keys, or secrets. The token
 * is stored in sessionStorage by the web app (never in localStorage, never
 * in Android SharedPreferences). The backend enforces all authorization.
 *
 * Network loss / reconnect: the app monitors connectivity and shows a banner
 * when the connection drops. The WebView automatically retries on reconnect.
 */
public class MainActivity extends ComponentActivity {

    private WebView webView;
    private boolean isConnected = true;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        webView = findViewById(R.id.webView);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMediaPlaybackRequiresUserGesture(false);

        // Keep the WebView from navigating away to external browsers.
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                view.loadUrl(request.getUrl().toString());
                return true;
            }
        });

        // Load the Owner Control Centre. The base URL is configured at build
        // time via OWNER_WEB_URL in build.gradle's buildConfigField, or falls
        // back to the dev server address for debug builds.
        String baseUrl = BuildConfig.OWNER_WEB_URL;
        webView.loadUrl(baseUrl);

        monitorNetwork();
    }

    /** Monitors network connectivity and shows a banner on disconnect. */
    private void monitorNetwork() {
        ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        NetworkRequest request = new NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .build();

        cm.registerNetworkCallback(request, new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(Network network) {
                updateConnection(true);
            }

            @Override
            public void onLost(Network network) {
                // Only update if we lost the last available network.
                if (cm.getActiveNetwork() == null) {
                    updateConnection(false);
                }
            }
        });
    }

    private void updateConnection(boolean connected) {
        isConnected = connected;
        View banner = findViewById(R.id.offlineBanner);
        if (banner != null) {
            banner.setVisibility(connected ? android.view.View.GONE : android.view.View.VISIBLE);
        }
        if (connected && !isFinishing()) {
            webView.reload();
        }
    }

    @Override
    public void onBackPressed() {
        if (webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
