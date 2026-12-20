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
        Intent intent = new Intent(getActivity(), FenbiLoginActivity.class);
        startActivityForResult(call, intent, "loginResult");
    }

    @ActivityCallback
    private void loginResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject ret = new JSObject();
        Intent data = result.getData();
        String cookie = data != null ? data.getStringExtra("cookie") : null;
        String error = data != null ? data.getStringExtra("error") : null;
        ret.put("cookie", cookie == null ? "" : cookie);
        if (error != null) ret.put("error", error);
        call.resolve(ret);
    }
}
