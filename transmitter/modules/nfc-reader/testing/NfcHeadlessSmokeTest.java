package com.remotemac.transmitter;

import android.app.Activity;
import android.app.Application;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.ContentValues;
import android.content.Intent;
import android.content.IntentFilter;
import android.database.sqlite.SQLiteDatabase;
import android.os.Build;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.os.Process;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.runner.AndroidJUnit4;
import com.facebook.react.ReactApplication;
import com.remotemac.nfc.NfcBackgroundService;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.io.ByteArrayOutputStream;
import org.json.JSONObject;
import org.json.JSONArray;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

/** Exercises private service + real bundled JS without any UI or configured receiver. */
@RunWith(AndroidJUnit4.class)
public class NfcHeadlessSmokeTest {
  @Test public void coldUnknownTagCompletesInJsWithoutMainActivity() throws Exception {
    runColdTask(false);
  }

  @Test public void coldMacTagAcquiresAndReleasesNativeLeasesWithoutReceiverOrActivity() throws Exception {
    runColdTask(true);
  }

  private void runColdTask(boolean configuredWithoutReceiver) throws Exception {
    final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
    final Application application = (Application) context.getApplicationContext();
    final ReactApplication react = (ReactApplication) application;
    assertNull("Test must begin without a React UI/runtime", react.getReactHost().getCurrentReactContext());
    final AtomicBoolean activityCreated = new AtomicBoolean(false);
    final AtomicBoolean jsCompleted = new AtomicBoolean(false);
    final CountDownLatch ended = new CountDownLatch(1);
    final String scanId = UUID.randomUUID().toString();
    final String raw = UUID.randomUUID().toString().replace("-", "").toUpperCase();
    final String serial = raw.replaceAll("(..)(?!$)", "$1:");
    if (configuredWithoutReceiver) {
      assertEquals("Fixture writes are permitted only in the isolated QA package", "com.remotemac.transmitter.nfcqa", context.getPackageName());
      SQLiteDatabase db = context.openOrCreateDatabase("RKStorage", 0, null);
      try {
        db.execSQL("CREATE TABLE IF NOT EXISTS catalystLocalStorage (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
        db.setVersion(1);
        JSONObject action = new JSONObject().put("actionType", "open_url").put("target", "server").put("val", "https://www.youtube.com/");
        JSONObject tag = new JSONObject().put("name", "Headless QA").put("actions", new JSONArray().put(action));
        JSONObject config = new JSONObject().put("schemaVersion", 1).put("tags", new JSONObject().put(serial, tag)).put("servers", new JSONArray());
        put(db, "remote-mac.nfc.v1", config.toString());
        put(db, "remote-mac.settings.v1", "{\"host\":\"\",\"transportMode\":\"wifi\",\"backgroundGestures\":false,\"shakeActions\":false}");
      } finally { db.close(); }
    }
    final Application.ActivityLifecycleCallbacks callbacks = new Application.ActivityLifecycleCallbacks() {
      public void onActivityCreated(Activity a, Bundle state) { activityCreated.set(true); }
      public void onActivityStarted(Activity a) {}
      public void onActivityResumed(Activity a) {}
      public void onActivityPaused(Activity a) {}
      public void onActivityStopped(Activity a) {}
      public void onActivitySaveInstanceState(Activity a, Bundle state) {}
      public void onActivityDestroyed(Activity a) {}
    };
    final BroadcastReceiver receiver = new BroadcastReceiver() {
      public void onReceive(Context ignored, Intent intent) {
        if (scanId.equals(intent.getStringExtra("scanId"))) {
          jsCompleted.set(intent.getBooleanExtra("fromJavaScript", false));
          ended.countDown();
        }
      }
    };
    application.registerActivityLifecycleCallbacks(callbacks);
    if (Build.VERSION.SDK_INT >= 33) context.registerReceiver(receiver, new IntentFilter(NfcBackgroundService.TASK_ENDED), Context.RECEIVER_NOT_EXPORTED);
    else context.registerReceiver(receiver, new IntentFilter(NfcBackgroundService.TASK_ENDED));
    try {
      Intent request = new Intent(context, NfcBackgroundService.class)
        .putExtra("serialId", serial).putExtra("scanId", scanId).putExtra("detectedAt", System.currentTimeMillis());
      assertNotNull(context.startForegroundService(request));
      assertTrue("Background task did not finish within its JS budget", ended.await(75, TimeUnit.SECONDS));
      assertTrue("Native fallback ended the task before JS completion", jsCompleted.get());
      assertNotNull("ReactHost did not start", react.getReactHost().getCurrentReactContext());
      assertFalse("Headless NFC created an Activity", activityCreated.get());
      if (configuredWithoutReceiver) {
        String logs = processLogs();
        for (String expected : new String[] {
          "Shared connection lease acquired", "Bluetooth background lease acquired",
          "Bluetooth background lease released", "Shared connection lease released"
        }) assertTrue("Missing native lease transition: " + expected + "\n" + logs, logs.contains(expected));
      }
    } finally {
      context.unregisterReceiver(receiver);
      application.unregisterActivityLifecycleCallbacks(callbacks);
      context.stopService(new Intent(context, NfcBackgroundService.class));
    }
  }

  private static void put(SQLiteDatabase db, String key, String value) {
    ContentValues row = new ContentValues(); row.put("key", key); row.put("value", value);
    assertTrue(db.insertWithOnConflict("catalystLocalStorage", null, row, SQLiteDatabase.CONFLICT_REPLACE) != -1);
  }

  private static String processLogs() throws Exception {
    ParcelFileDescriptor output = InstrumentationRegistry.getInstrumentation().getUiAutomation()
      .executeShellCommand("logcat -d --pid=" + Process.myPid());
    try (ParcelFileDescriptor.AutoCloseInputStream input = new ParcelFileDescriptor.AutoCloseInputStream(output)) {
      ByteArrayOutputStream bytes = new ByteArrayOutputStream(); byte[] buffer = new byte[4096]; int count;
      while ((count = input.read(buffer)) != -1) bytes.write(buffer, 0, count);
      return bytes.toString("UTF-8");
    }
  }
}
