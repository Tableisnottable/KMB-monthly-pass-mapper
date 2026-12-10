package org.transitcompass.app;

import android.Manifest;
import android.app.Activity;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.*;
import android.webkit.*;
import androidx.webkit.*;
import java.util.Collections;
import org.json.*;

public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://kmb-monthly-pass-mapper.tableisnottable.workers.dev";
    private WebView web;
    private JavaScriptReplyProxy reply;
    private JSONObject pending;
    private boolean readyToLaunch;
    private String launchingId;
    private GeolocationPermissions.Callback pendingLocation;
    private boolean visible;
    private final BroadcastReceiver updates = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) { sendLatest(); }
    };

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        web = new WebView(this);
        setContentView(web);
        web.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets bars = insets.getInsets(android.view.WindowInsets.Type.systemBars() | android.view.WindowInsets.Type.displayCutout());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            }
            return insets;
        });
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                if (!trusted(Uri.parse(origin)) || pendingLocation != null) { callback.invoke(origin, false, false); return; }
                if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
                    callback.invoke(origin, true, false);
                } else {
                    pendingLocation = (ignored, allowed, retain) -> callback.invoke(origin, allowed, false);
                    requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, 3);
                }
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (!request.isForMainFrame() || trusted(url)) return false;
                if ("https".equals(url.getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, url)); } catch (ActivityNotFoundException ignored) { }
                }
                return true;
            }
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) { reply = null; }
        });
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "TransitCompassNavigation", Collections.singleton(ORIGIN), (view, message, origin, main, proxy) -> {
                if (!main || !trusted(origin)) return;
                reply = proxy;
                try { receive(new JSONObject(message.getData())); } catch (JSONException | RuntimeException ignored) { }
            });
        }
        IntentFilter filter = new IntentFilter(NavigationService.UPDATE);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(updates, filter, RECEIVER_NOT_EXPORTED);
        else registerReceiver(updates, filter, getPackageName() + ".NAVIGATION_INTERNAL", null);
        web.loadUrl(ORIGIN + "/");
    }

    private static boolean trusted(Uri uri) {
        return "https".equals(uri.getScheme()) && "kmb-monthly-pass-mapper.tableisnottable.workers.dev".equals(uri.getHost())
            && (uri.getPort() == -1 || uri.getPort() == 443);
    }

    private void receive(JSONObject message) throws JSONException {
        switch (message.getString("action")) {
            case "sync": sendLatest(); break;
            case "start":
                JSONObject request = message.getJSONObject("session");
                new NavigationSession(request);
                if (!visible || pending != null) { status(request, "unavailable"); return; }
                pending = request;
                if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, 1);
                } else askNotifications();
                break;
            case "move": case "stop":
                String action = message.getString("action"), id = message.getString("id");
                if (pending != null && pending.optString("id").equals(id)) {
                    if ("move".equals(action)) {
                        int index = pending.getInt("index"), next = message.optInt("index", -1);
                        int last = pending.getJSONArray("steps").length() - 1;
                        if (message.optInt("expected", -1) != index || next < 0 || next > last || Math.abs(next - index) != 1) return;
                        pending.put("index", next);
                        status(pending, next == last ? "arrived" : "starting");
                        if (next != last) return;
                    }
                    pending = null;
                    readyToLaunch = false;
                    return;
                }
                JSONObject state = NavigationService.latest;
                boolean running = state != null && "running".equals(state.optString("status")) && state.optString("id").equals(id);
                if (!running && !id.equals(launchingId)) return;
                startService(new Intent(this, NavigationService.class).setAction(action)
                    .putExtra("id", id).putExtra("index", message.optInt("index", -1)).putExtra("expected", message.optInt("expected", -1)));
                break;
        }
    }

    private void askNotifications() {
        if (pending == null) return;
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 2);
        } else launchNavigation();
    }

    private void launchNavigation() {
        JSONObject request = pending;
        if (request == null) return;
        readyToLaunch = !visible;
        if (readyToLaunch) return;
        pending = null;
        try {
            startForegroundService(new Intent(this, NavigationService.class).setAction("start").putExtra("session", request.toString()));
            launchingId = request.optString("id");
        } catch (RuntimeException error) { status(request, "unavailable"); }
    }

    private void status(JSONObject request, String status) {
        if (request == null) return;
        try { send(new JSONObject().put("id", request.getString("id")).put("index", request.getInt("index")).put("status", status)); }
        catch (JSONException ignored) { }
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request == 1) {
            if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) askNotifications();
            else { status(pending, "denied"); pending = null; }
        } else if (request == 2) launchNavigation();
        else if (request == 3 && pendingLocation != null) {
            pendingLocation.invoke(ORIGIN, checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED, false);
            pendingLocation = null;
        }
    }

    private void send(JSONObject data) {
        if (data != null && reply != null) {
            try { reply.postMessage(data.toString()); } catch (IllegalStateException ignored) { reply = null; }
        }
    }
    private void sendLatest() {
        JSONObject state = NavigationService.latest;
        if (state != null && state.optString("id").equals(launchingId)) launchingId = null;
        if (visible) send(state);
    }
    @Override protected void onResume() {
        super.onResume();
        visible = true;
        if (readyToLaunch) launchNavigation();
        sendLatest();
    }
    @Override protected void onPause() { visible = false; super.onPause(); }
    @Override protected void onDestroy() {
        unregisterReceiver(updates);
        reply = null;
        if (web.getParent() instanceof android.view.ViewGroup) ((android.view.ViewGroup) web.getParent()).removeView(web);
        web.destroy();
        super.onDestroy();
    }
}
