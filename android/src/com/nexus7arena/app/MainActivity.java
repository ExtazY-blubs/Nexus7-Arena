package com.nexus7arena.app;

import android.Manifest;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.view.View;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.DownloadListener;
import android.widget.Toast;

/**
 * Nexus7 Arena — native Android shell around the live website (one codebase: same pages, accounts and data).
 * - Camera: a page asks (chat camera, gate QR scanner) -> Android CAMERA permission is asked once, then the
 *   request is granted or denied — always answered, so no permission dialog can hang.
 * - Photos: the system photo picker (no storage permission). Location: asked only when sharing a location.
 * - Downloads (voucher PDFs) go through Android's download manager with the signed-in cookies.
 * - Phone, WhatsApp, maps and other sites open in their own apps; the venue site stays inside the app.
 * - The site address is set on first start (assets/setup.html) and can be changed from the offline screen.
 */
public class MainActivity extends Activity {
    private static final int REQ_CAMERA = 11, REQ_LOCATION = 12, REQ_FILE = 21;
    private static final String PREFS = "nx7", KEY_URL = "server_url";
    private WebView web;
    private String home = "";
    private PermissionRequest pendingPermission;
    private String pendingGeoOrigin;
    private GeolocationPermissions.Callback pendingGeo;
    private ValueCallback<Uri[]> fileCallback;
    private volatile String currentUrl = "";

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        Window w = getWindow();
        w.setStatusBarColor(Color.parseColor("#0F0C0A"));
        w.setNavigationBarColor(Color.parseColor("#0F0C0A"));
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#0F0C0A"));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setGeolocationEnabled(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        s.setTextZoom(100);
        s.setUserAgentString(s.getUserAgentString() + " Nexus7App/" + BuildInfo.VERSION + " (Android)");
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);

        web.addJavascriptInterface(new Bridge(), "Nexus7App");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        web.setDownloadListener(new Downloads());

        home = getSharedPreferences(PREFS, MODE_PRIVATE).getString(KEY_URL, BuildInfo.DEFAULT_URL);
        if (saved != null) web.restoreState(saved);
        else if (home == null || home.isEmpty()) showSetup("");
        else openSite(getIntent());
    }

    private void openSite(Intent i) {
        Uri link = i != null ? i.getData() : null;
        web.loadUrl(link != null && isOurSite(link) ? link.toString() : home);
    }

    private void showSetup(String error) {
        web.loadUrl("file:///android_asset/setup.html" + (error.isEmpty() ? "" : "#" + Uri.encode(error)));
    }

    private boolean isOurSite(Uri u) {
        if (home == null || home.isEmpty() || u == null || u.getHost() == null) return false;
        Uri h = Uri.parse(home);
        return u.getHost().equalsIgnoreCase(h.getHost()) && "https".equalsIgnoreCase(u.getScheme());
    }

    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); if (i.getData() != null && isOurSite(i.getData())) web.loadUrl(i.getData().toString()); }
    @Override protected void onSaveInstanceState(Bundle out) { super.onSaveInstanceState(out); web.saveState(out); }
    @Override protected void onPause() { super.onPause(); CookieManager.getInstance().flush(); web.onPause(); }
    @Override protected void onResume() { super.onResume(); web.onResume(); }
    @Override protected void onDestroy() { if (web != null) { web.stopLoading(); web.destroy(); } super.onDestroy(); }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack(); else moveTaskToBack(true);
    }

    /** Called from assets/setup.html and the offline screen. Only https addresses are accepted. */
    private class Bridge {
        @JavascriptInterface public String getServer() { return home == null ? "" : home; }
        @JavascriptInterface public String version() { return BuildInfo.VERSION; }
        @JavascriptInterface public boolean setServer(String url) {
            if (!currentUrl.startsWith("file:///android_asset/")) return false; // only the app's own setup screen may change it
            Uri u = Uri.parse(url == null ? "" : url.trim());
            if (!"https".equalsIgnoreCase(u.getScheme()) || u.getHost() == null || u.getHost().isEmpty()) return false;
            final String clean = "https://" + u.getHost() + (u.getPort() > 0 ? ":" + u.getPort() : "") + "/";
            getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_URL, clean).apply();
            home = clean;
            runOnUiThread(new Runnable() { public void run() { web.clearHistory(); web.loadUrl(clean); } });
            return true;
        }
        @JavascriptInterface public void retry() { runOnUiThread(new Runnable() { public void run() { web.loadUrl(home); } }); }
    }

    private class Client extends WebViewClient {
        @Override public void onPageStarted(WebView v, String url, android.graphics.Bitmap icon) { currentUrl = url == null ? "" : url; }
        @Override
        public boolean shouldOverrideUrlLoading(WebView v, String url) { // the String form works on every Android version
            Uri u = Uri.parse(url);
            String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase();
            if (scheme.equals("file")) return false;                       // the bundled setup / offline screens
            if (isOurSite(u)) return false;                                // the venue site stays in the app
            try {
                Intent i = scheme.equals("intent") ? Intent.parseUri(u.toString(), Intent.URI_INTENT_SCHEME) : new Intent(Intent.ACTION_VIEW, u);
                i.addCategory(Intent.CATEGORY_BROWSABLE);
                startActivity(i);
            } catch (Exception e) {
                Toast.makeText(MainActivity.this, R.string.no_app, Toast.LENGTH_SHORT).show();
            }
            return true;
        }

        @Override
        public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
            if (r.isForMainFrame()) v.loadUrl("file:///android_asset/offline.html#" + Uri.encode(String.valueOf(e.getDescription())));
        }
    }

    private class Chrome extends WebChromeClient {
        @Override
        public void onPermissionRequest(final PermissionRequest request) {
            runOnUiThread(new Runnable() { public void run() {
                if (!isOurSite(request.getOrigin())) { request.deny(); return; }
                boolean wantsCamera = false;
                for (String res : request.getResources()) if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)) wantsCamera = true;
                if (!wantsCamera) { request.deny(); return; }
                if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(new String[] { PermissionRequest.RESOURCE_VIDEO_CAPTURE });
                } else {
                    if (pendingPermission != null) pendingPermission.deny();
                    pendingPermission = request;
                    requestPermissions(new String[] { Manifest.permission.CAMERA }, REQ_CAMERA);
                }
            } });
        }

        @Override
        public void onPermissionRequestCanceled(PermissionRequest request) { if (request == pendingPermission) pendingPermission = null; }

        @Override
        public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
            if (!isOurSite(Uri.parse(origin))) { callback.invoke(origin, false, false); return; }
            if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) { callback.invoke(origin, true, false); return; }
            pendingGeoOrigin = origin; pendingGeo = callback;
            requestPermissions(new String[] { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }, REQ_LOCATION);
        }

        @Override
        public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = cb;
            Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
            pick.addCategory(Intent.CATEGORY_OPENABLE);
            String[] types = params.getAcceptTypes();
            String type = types != null && types.length > 0 && types[0] != null && !types[0].isEmpty() ? types[0] : "*/*";
            pick.setType(type.contains("/") ? type : "*/*");
            if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            try { startActivityForResult(Intent.createChooser(pick, null), REQ_FILE); }
            catch (ActivityNotFoundException e) { fileCallback = null; cb.onReceiveValue(null); return false; }
            return true;
        }
    }

    @Override
    protected void onActivityResult(int req, int result, Intent data) {
        if (req == REQ_FILE && fileCallback != null) {
            Uri[] out = null;
            if (result == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    out = new Uri[data.getClipData().getItemCount()];
                    for (int i = 0; i < out.length; i++) out[i] = data.getClipData().getItemAt(i).getUri();
                } else if (data.getData() != null) out = new Uri[] { data.getData() };
            }
            fileCallback.onReceiveValue(out);   // always answered (also when cancelled), so the page never waits
            fileCallback = null;
            return;
        }
        super.onActivityResult(req, result, data);
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] perms, int[] results) {
        boolean granted = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
        if (req == REQ_CAMERA && pendingPermission != null) {
            if (granted) pendingPermission.grant(new String[] { PermissionRequest.RESOURCE_VIDEO_CAPTURE });
            else { pendingPermission.deny(); Toast.makeText(this, R.string.camera_needed, Toast.LENGTH_LONG).show(); }
            pendingPermission = null;
        } else if (req == REQ_LOCATION && pendingGeo != null) {
            pendingGeo.invoke(pendingGeoOrigin, granted, false);
            pendingGeo = null; pendingGeoOrigin = null;
        }
    }

    private class Downloads implements DownloadListener {
        @Override
        public void onDownloadStart(String url, String ua, String disposition, String mime, long length) {
            try {
                DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
                String name = URLUtil.guessFileName(url, disposition, mime);
                r.setMimeType(mime);
                String cookie = CookieManager.getInstance().getCookie(url);
                if (cookie != null) r.addRequestHeader("Cookie", cookie);
                r.addRequestHeader("User-Agent", ua);
                r.setTitle(name);
                r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
                ((DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE)).enqueue(r);
                Toast.makeText(MainActivity.this, R.string.downloading, Toast.LENGTH_SHORT).show();
            } catch (Exception e) {
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); } catch (Exception ignored) { }
            }
        }
    }
}
