package com.fenbi.review;

import android.content.Intent;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "FenbiLogin")
public class FenbiLoginPlugin extends Plugin {

    @PluginMethod
    public void openLogin(PluginCall call) {
        // target: fenbi（默认，粉笔）/ bilibili（B站，取字幕用）
        String target = call.getString("target", "fenbi");
        Intent intent = new Intent(getActivity(), FenbiLoginActivity.class);
        intent.putExtra("target", target == null ? "fenbi" : target);
        startActivityForResult(call, intent, "loginResult");
    }

    @ActivityCallback
    private void loginResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject ret = new JSObject();
        Intent data = result.getData();
        if (result.getResultCode() != android.app.Activity.RESULT_OK || data == null) {
            // 用户按返回键取消登录，不能当成功处理
            ret.put("cookie", "");
            ret.put("error", "已取消登录");
            call.resolve(ret);
            return;
        }
        String cookie = data.getStringExtra("cookie");
        String error = data.getStringExtra("error");
        ret.put("cookie", cookie == null ? "" : cookie);
        if (error != null) ret.put("error", error);
        call.resolve(ret);
    }
}
