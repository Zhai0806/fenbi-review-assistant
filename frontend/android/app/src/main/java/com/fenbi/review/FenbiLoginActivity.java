package com.fenbi.review;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.view.Gravity;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * App 内嵌网页登录页：用户登录后点「读取 Cookie」，通过 CookieManager 读取并返回给 JS。
 * target=fenbi 登录粉笔网；target=bilibili 登录B站（取字幕用，只需 SESSDATA）。
 * 这样手机上就不用再开电脑去浏览器里复制 Cookie。
 */
public class FenbiLoginActivity extends Activity {
    private WebView webView;
    private boolean isBili = false;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        String target = getIntent() != null ? getIntent().getStringExtra("target") : null;
        isBili = "bilibili".equals(target);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#f4f6fb"));

        LinearLayout top = new LinearLayout(this);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setPadding(dp(14), dp(10), dp(14), dp(10));
        top.setBackgroundColor(Color.WHITE);

        TextView title = new TextView(this);
        title.setText(isBili ? "登录B站后点右侧按钮" : "登录粉笔网后点右侧按钮");
        title.setTextSize(14);
        title.setTextColor(Color.parseColor("#1e293b"));
        top.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        Button done = new Button(this);
        done.setText("读取 Cookie");
        done.setAllCaps(false);
        done.setTextSize(13);
        done.setOnClickListener(v -> finishWithCookie());
        top.addView(done);
        root.addView(top);

        webView = new WebView(this);
        root.addView(webView, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        setContentView(root);

        // 适配 Android 15 edge-to-edge：给根布局留出状态栏/刘海和导航栏
        androidx.core.view.ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            androidx.core.graphics.Insets bars = insets.getInsets(
                androidx.core.view.WindowInsetsCompat.Type.systemBars()
                    | androidx.core.view.WindowInsetsCompat.Type.displayCutout());
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return insets;
        });

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        // 去掉 WebView 标识，避免被识别为内置浏览器
        settings.setUserAgentString(settings.getUserAgentString().replace("; wv", ""));

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(webView, true);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, android.webkit.WebResourceRequest request) {
                String url = request.getUrl().toString();
                // 粉笔部分旧链接仍是 http，统一升级为 https，避免被明文流量策略拦截
                if (url.startsWith("http://") && url.contains("fenbi.com")) {
                    view.loadUrl(url.replaceFirst("^http://", "https://"));
                    return true;
                }
                return false;
            }
        });
        if (isBili) {
            webView.loadUrl("https://www.bilibili.com/");
        } else {
            // spa.fenbi.com 会 301 到 http://www.fenbi.com/，直接加载 https 首页
            webView.loadUrl("https://www.fenbi.com/");
        }
    }

    private int dp(int v) {
        return (int) (v * getResources().getDisplayMetrics().density + 0.5f);
    }

    // 登录态 Cookie 判断放宽：粉笔不同端可能只有 userid/persistent，不一定带 sid
    private boolean hasLoginCookie(String c) {
        if (c == null || c.isEmpty()) return false;
        if (isBili) return c.contains("SESSDATA=");
        return c.contains("sid=") || c.contains("userid=") || c.contains("persistent=") || c.contains("UID=");
    }

    private void finishWithCookie() {
        CookieManager cm = CookieManager.getInstance();
        String cookie = null;
        if (isBili) {
            cookie = cm.getCookie("https://www.bilibili.com");
            if (!hasLoginCookie(cookie)) cookie = cm.getCookie("https://api.bilibili.com");
            if (!hasLoginCookie(cookie)) cookie = cm.getCookie("https://passport.bilibili.com");
        } else {
            cookie = cm.getCookie("https://tiku.fenbi.com");
            if (!hasLoginCookie(cookie)) cookie = cm.getCookie("https://www.fenbi.com");
            if (!hasLoginCookie(cookie)) cookie = cm.getCookie("https://spa.fenbi.com");
            if (!hasLoginCookie(cookie)) cookie = cm.getCookie("https://www.fenbi.com/");
        }
        Intent data = new Intent();
        if (!hasLoginCookie(cookie)) {
            data.putExtra("cookie", "");
            data.putExtra("error", isBili ? "还没有检测到B站登录（SESSDATA），请先完成B站登录" : "还没有检测到登录 Cookie，请先完成粉笔登录");
        } else {
            data.putExtra("cookie", cookie);
        }
        setResult(RESULT_OK, data);
        finish();
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
