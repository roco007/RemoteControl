package com.remotemac.widgets

import android.appwidget.AppWidgetHost
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context

/** Uses the provider's own package authority; never allocates IDs or deletes a launcher host. */
internal object WidgetRemoval {
  private const val HOST_ID = 0x524D57
  private val providers = mapOf(
    "voice" to "com.remotemac.widgets.VoiceControlWidgetProvider",
    "soundLight" to "com.remotemac.widgets.SoundLightWidgetProvider",
    "gestures" to "com.remotemac.gestures.GestureWidgetProvider",
    "mouse" to "com.remotemac.widgets.MouseControlWidgetProvider",
  )
  private fun query(context: Context, kind: String): Set<Int> = AppWidgetManager.getInstance(context)
    .getAppWidgetIds(ComponentName(context.packageName, providers.getValue(kind))).toSet()
  fun counts(context: Context) = WidgetRemovalPolicy.counts { query(context, it) }
  fun remove(context: Context, kind: String): Map<String, Int> {
    val host = AppWidgetHost(context.applicationContext, HOST_ID)
    return WidgetRemovalPolicy.remove(kind, { query(context, it) }, { provider, id ->
      when (provider) {
        "voice" -> ControlWidgetVoiceService.widgetDeleted(id, "Voice control stopped for widget removal. A sent Mac action may still finish.")
        "soundLight" -> {
          val cleanup = listOf<() -> Unit>(
            { ControlWidgetActionService.widgetDeleted(id, "Widget control stopped for removal. A sent Mac action may still finish.") },
            { WidgetDialService.widgetDeleted(id, "Disc control stopped for widget removal.") },
            { FloatingDialService.widgetDeleted(id, "Floating disc closed for widget removal.") },
            { WidgetDialService.invalidateDocument(context, id) },
          ).map { runCatching(it) }
          cleanup.firstOrNull { it.isFailure }?.getOrThrow()
        }
        "mouse" -> FloatingMouseService.widgetDeleted(id, "Mouse controls stopped for widget removal.")
        // Gesture enablement and calibration are global, not owned by a widget instance.
        else -> Unit
      }
    }, { id -> host.deleteAppWidgetId(id) }, { provider, id ->
      if (provider != "gestures") ControlWidgets.delete(context, id)
    }, { provider, id ->
      // Failed deletion keeps the widget. Issue fresh idle controls without restarting its canceled task.
      if (provider == "mouse") ControlWidgets.renderMouse(context, id)
      else if (provider != "gestures") ControlWidgets.render(context, id, provider == "voice")
    }).toMap()
  }
}
