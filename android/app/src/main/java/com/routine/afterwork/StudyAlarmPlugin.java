package com.routine.afterwork;

import com.getcapacitor.JSArray;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "StudyAlarm")
public class StudyAlarmPlugin extends Plugin {

    @PluginMethod
    public void sync(PluginCall call) {
        JSArray alarms = call.getArray("alarms", new JSArray());
        StudyAlarms.save(getContext(), alarms.toString());
        StudyAlarms.scheduleNext(getContext(), System.currentTimeMillis());
        call.resolve();
    }
}
