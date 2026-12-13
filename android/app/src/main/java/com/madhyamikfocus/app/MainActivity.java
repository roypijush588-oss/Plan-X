package com.madhyamikfocus.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(StudyAlarmPlugin.class);
        super.onCreate(savedInstanceState);
        AlarmNotificationHelper.ensureNotificationChannels(this);
    }
}
