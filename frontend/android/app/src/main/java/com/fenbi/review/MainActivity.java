package com.fenbi.review;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(FenbiLoginPlugin.class);
        registerPlugin(LocalAsrPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
