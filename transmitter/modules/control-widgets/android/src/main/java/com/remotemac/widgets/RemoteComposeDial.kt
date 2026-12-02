package com.remotemac.widgets

import android.app.PendingIntent
import android.content.Context
import android.os.Build
import android.widget.RemoteViews
import androidx.annotation.RequiresApi
import androidx.compose.remote.creation.profile.RcPlatformProfiles
import androidx.compose.remote.creation.profile.WidgetsProfileWriterV6

/** The Android 16 platform player runs V6 paint-time host actions; later players need revalidation. */
internal object RemoteComposeDial {
  fun supported(): Boolean = Build.VERSION.SDK_INT == 36 && try {
    RemoteViews.DrawInstructions.getSupportedVersion() == 6L
  } catch (_: LinkageError) { false }

  fun create(context: Context, widgetId: Int, control: String, ready: Boolean,
    operationId: String?, generation: String, callback: PendingIntent): RemoteViews? {
    if (!supported() || widgetId <= 0 || generation.isBlank()) return null
    return try { createV6(context, widgetId, control, ready, operationId, callback) }
      catch (_: RuntimeException) { null }
      catch (_: LinkageError) { null }
  }

  @RequiresApi(36)
  private fun createV6(context: Context, widgetId: Int, control: String, ready: Boolean,
    operationId: String?, callback: PendingIntent): RemoteViews {
    val defaultStatus = when {
      ready -> "Spin to adjust · Center to switch"
      operationId != null -> "Connecting…"
      else -> "Touch to connect"
    }
    val saved = ControlWidgets.prefs(context).getString("status_$widgetId", null)
    // Status messages originate in our private service. Limit line length/control characters.
    val status = if (!ready && operationId == null && !saved.isNullOrBlank())
      saved.replace(Regex("[\\p{Cntrl}\\s]+"), " ").take(52) else defaultStatus
    val writer = WidgetsProfileWriterV6(300, 300,
      "${if (control == "volume") "Mac Sound" else "Mac display brightness"}. $defaultStatus",
      RcPlatformProfiles.WIDGETS_V6)
    val bytes = RemoteComposeDialDocument.write(writer, control, ready, status)
    return RemoteViews(RemoteViews.DrawInstructions.Builder(listOf(bytes)).build()).apply {
      setOnClickResponse(RemoteComposeDialDocument.INPUT_ACTION_ID,
        RemoteViews.RemoteResponse.fromPendingIntent(callback))
    }
  }
}
