package com.alreader.webreader;

import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Bundle;
import android.os.Build;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.view.WindowManager;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onNewIntent(android.content.Intent intent) {
        super.onNewIntent(intent);
        EcoPlugin.handle(this, intent);
        if (bridge != null && bridge.getWebView() != null) {
            final WebView web = bridge.getWebView();
            web.post(() -> web.evaluateJavascript("window.dispatchEvent(new Event('fo-eco'))", null));
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        // После возврата в приложение заставляем окно заново применить отступы и перерисоваться.
        try {
            getWindow().getDecorView().requestApplyInsets();
            if (bridge != null && bridge.getWebView() != null) {
                bridge.getWebView().requestLayout();
                bridge.getWebView().postInvalidateOnAnimation();
            }
        } catch (Throwable ignore) {
        }
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ReaderNativePlugin.class);
        registerPlugin(EcoPlugin.class);
        if (savedInstanceState == null) EcoPlugin.handle(this, getIntent()); // книга из «Полки»
        // Прозрачные строка состояния и навигация, страница рисуется под ними (на Android 15+ это и так включено).
        // Только на телефонах: на планшете (ширина от 600dp) оставляем поведение как до мобильной правки.
        final boolean phone = getResources().getConfiguration().smallestScreenWidthDp < 600;
        if (phone) EdgeToEdge.enable(this);
        super.onCreate(savedInstanceState);
        // Страница книги, нарисованная Android, лежит под WebView; интерфейс остаётся веб-читалкой.
        if (bridge != null && bridge.getWebView() != null) {
            final WebView web = bridge.getWebView();
            final FoCurl curl = new FoCurl(this);
            final FoPage page = new FoPage(this, web, curl);
            ((ViewGroup) web.getParent()).addView(page, 0, new ViewGroup.LayoutParams(-1, -1));
            ((ViewGroup) web.getParent()).addView(curl, 1, new ViewGroup.LayoutParams(-1, -1)); // загиб листа — над страницей
            web.addJavascriptInterface(page, "FoNative");
            web.loadUrl(bridge.getLocalUrl()); // мост виден только странице, загруженной после его добавления
        }
        // Фон окна и веб-вида — тёмный, а не заставка проекта: если где-то веб-страница не дотянет до края, будет видна не заставка.
        getWindow().setBackgroundDrawable(new ColorDrawable(Color.parseColor("#14102b")));
        if (bridge != null && bridge.getWebView() != null) bridge.getWebView().setBackgroundColor(Color.parseColor("#14102b"));
        if (phone && Build.VERSION.SDK_INT >= 29) getWindow().setNavigationBarContrastEnforced(false);
        if (phone && Build.VERSION.SDK_INT >= 28) getWindow().getAttributes().layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;

        // Жест «назад»: сначала спрашиваем страницу (закрыть панель / выйти из книги в список).
        // Если страница ничего не закрыла (мы уже в списке книг) — обычное поведение, выход из приложения.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (bridge == null || bridge.getWebView() == null) { passThrough(); return; }
                final OnBackPressedCallback self = this;
                bridge.getWebView().evaluateJavascript(
                    "(function(){try{return window.__alBack?window.__alBack():false}catch(e){return false}})()",
                    value -> {
                        if (!"true".equals(value)) {
                            self.setEnabled(false);
                            getOnBackPressedDispatcher().onBackPressed();
                            self.setEnabled(true);
                        }
                    });
            }

            private void passThrough() {
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            }
        });
    }
}
