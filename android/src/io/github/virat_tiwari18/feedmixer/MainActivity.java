package io.github.virat_tiwari18.feedmixer;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.*;
import android.widget.FrameLayout;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Shows the bundled web app. The app's own files never come from the network; only feed.json does. */
public class MainActivity extends Activity {
    // Google's reserved hostname for in-app content: it gives the page a normal https origin without a server.
    static final String HOST = "appassets.androidplatform.net", ORIGIN = "https://" + HOST + "/";
    static final String FEED = "https://virat-tiwari18.github.io/FeedMixer/data/feed.json";
    static final int PICK = 1, SAVE = 2, MAX_FEED = 20 << 20;
    static final Pattern GENERATED = Pattern.compile("^\\{\"version\":1,\"generated\":\"([0-9T:.Z-]{20,30})\"");

    FrameLayout root;
    WebView web;
    View full;
    WebChromeClient.CustomViewCallback fullDone;
    ValueCallback<Uri[]> picked;
    String toSave;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        root = new FrameLayout(this);
        web = new WebView(this);
        web.setBackgroundColor(Color.TRANSPARENT);
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true); // interests, votes and saved posts
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(false); // the tap on Play happens outside the player's frame
        s.setUserAgentString(s.getUserAgentString() + " FeedMixerApp/1");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        if (state == null || web.restoreState(state) == null) web.loadUrl(start(getIntent()));
    }

    /** A link shared from another app opens the Sources page with the link filled in; nothing is added until confirmed. */
    static String start(Intent i) {
        String t = i != null && Intent.ACTION_SEND.equals(i.getAction()) ? i.getStringExtra(Intent.EXTRA_TEXT) : null;
        return ORIGIN + "index.html" + (t == null ? "" : "?add=" + Uri.encode(t.substring(0, Math.min(t.length(), 500))) + "#sources");
    }

    @Override protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        if (Intent.ACTION_SEND.equals(i.getAction())) web.loadUrl(start(i));
    }

    class Client extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (!r.isForMainFrame() || HOST.equals(u.getHost())) return false;
            if (r.hasGesture() && ("https".equals(u.getScheme()) || "http".equals(u.getScheme()))) open(u);
            return true; // the app itself never navigates away
        }

        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (!HOST.equals(u.getHost())) return null;
            String p = u.getPath() == null ? "" : u.getPath().replaceFirst("^/", "");
            if (p.isEmpty()) p = "index.html";
            try {
                InputStream in = p.equals("data/feed.json") ? feed() : getAssets().open("www/" + p);
                return new WebResourceResponse(mime(p), p.matches(".*\\.(png|woff2)") ? null : "utf-8", in);
            } catch (IOException e) {
                return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", null, new ByteArrayInputStream(new byte[0]));
            }
        }
    }

    static String mime(String p) {
        switch (p.substring(p.lastIndexOf('.') + 1)) {
            case "html": return "text/html";
            case "js": return "text/javascript";
            case "css": return "text/css";
            case "json": return "application/json";
            case "svg": return "image/svg+xml";
            case "png": return "image/png";
            case "woff2": return "font/woff2";
            case "webmanifest": return "application/manifest+json";
            default: return "application/octet-stream";
        }
    }

    /** The newest of: the published feed, the last one downloaded, the one built into the app. */
    synchronized InputStream feed() throws IOException {
        File saved = new File(getFilesDir(), "feed.json");
        byte[] best;
        try (InputStream in = getAssets().open("www/data/feed.json")) { best = read(in); }
        if (saved.exists()) best = newer(best, Files.readAllBytes(saved.toPath()));
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(FEED).openConnection();
            c.setConnectTimeout(6000);
            c.setReadTimeout(10000);
            try {
                if (c.getResponseCode() == 200) {
                    byte[] net;
                    try (InputStream in = c.getInputStream()) { net = read(in); }
                    if (newer(best, net) == net) {
                        best = net;
                        File tmp = new File(getFilesDir(), "feed.tmp");
                        Files.write(tmp.toPath(), net);
                        Files.move(tmp.toPath(), saved.toPath(), StandardCopyOption.REPLACE_EXISTING);
                    }
                }
            } finally { c.disconnect(); }
        } catch (IOException offline) { /* keep the best copy already on the phone */ }
        return new ByteArrayInputStream(best);
    }

    static byte[] read(InputStream in) throws IOException {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] b = new byte[1 << 16];
        for (int n; (n = in.read(b)) > 0; ) { o.write(b, 0, n); if (o.size() > MAX_FEED) throw new IOException("Feed too large"); }
        return o.toByteArray();
    }

    static byte[] newer(byte[] a, byte[] b) { return stamp(b).compareTo(stamp(a)) > 0 ? b : a; }

    /** Empty for anything that is not a complete FeedMixer feed, so it always loses. */
    static String stamp(byte[] b) {
        Matcher m = GENERATED.matcher(new String(b, 0, Math.min(b.length, 100), StandardCharsets.UTF_8));
        return b.length > 100 && b[b.length - 1] == '}' && m.find() ? m.group(1) : "";
    }

    void open(Uri u) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE)); } catch (ActivityNotFoundException ignored) { }
    }

    class Chrome extends WebChromeClient {
        /** The page asks to save an export through prompt(); other origins, such as the video player, are refused. */
        @Override public boolean onJsPrompt(WebView v, String url, String message, String value, JsPromptResult r) {
            if (!"feedmixer:export".equals(message) || !url.startsWith(ORIGIN)) { r.cancel(); return true; }
            toSave = value;
            r.confirm("ok");
            Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/json").putExtra(Intent.EXTRA_TITLE, "feedmixer-export.json");
            try { startActivityForResult(i, SAVE); } catch (ActivityNotFoundException e) { toSave = null; }
            return true;
        }

        @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
            if (picked != null) picked.onReceiveValue(null);
            picked = cb;
            // Some file apps label .json as plain text, so do not filter by type; the page checks the content.
            try { startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), PICK); }
            catch (ActivityNotFoundException e) { picked = null; return false; }
            return true;
        }

        @Override public void onShowCustomView(View v, CustomViewCallback done) {
            full = v; fullDone = done;
            v.setBackgroundColor(Color.BLACK);
            root.addView(v, new FrameLayout.LayoutParams(-1, -1));
            bars(false);
        }

        @Override public void onHideCustomView() {
            if (full == null) return;
            root.removeView(full); full = null; fullDone = null;
            bars(true);
        }
    }

    @SuppressWarnings("deprecation") void bars(boolean show) {
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c == null) return;
            c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            if (show) c.show(WindowInsets.Type.systemBars()); else c.hide(WindowInsets.Type.systemBars());
        } else root.setSystemUiVisibility(show ? 0 : View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        Uri u = result == RESULT_OK && data != null ? data.getData() : null;
        if (code == PICK && picked != null) { picked.onReceiveValue(u == null ? null : new Uri[] { u }); picked = null; }
        if (code == SAVE) {
            if (u != null && toSave != null) try (OutputStream o = getContentResolver().openOutputStream(u, "wt")) { o.write(toSave.getBytes(StandardCharsets.UTF_8)); }
            catch (IOException e) { android.widget.Toast.makeText(this, "The export could not be saved there.", android.widget.Toast.LENGTH_LONG).show(); }
            toSave = null;
        }
    }

    @SuppressWarnings("deprecation") @Override public void onBackPressed() {
        if (fullDone != null) fullDone.onCustomViewHidden();
        else if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override protected void onSaveInstanceState(Bundle b) { super.onSaveInstanceState(b); web.saveState(b); }
    @Override protected void onPause() { super.onPause(); web.onPause(); }
    @Override protected void onResume() { super.onResume(); web.onResume(); }
    @Override protected void onDestroy() { ((ViewGroup) web.getParent()).removeView(web); web.destroy(); super.onDestroy(); }
}
