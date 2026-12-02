package com.remotemac.widgets

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.widget.RemoteViews
import android.widget.Toast

internal object ControlWidgets {
  fun prefs(context: Context) = context.getSharedPreferences("remote_mac_control_widgets", Context.MODE_PRIVATE)
  fun component(context: Context, voice: Boolean) = ComponentName(context,
    if (voice) VoiceControlWidgetProvider::class.java else SoundLightWidgetProvider::class.java)
  fun exists(context: Context, id: Int, voice: Boolean) = id != AppWidgetManager.INVALID_APPWIDGET_ID &&
    AppWidgetManager.getInstance(context).getAppWidgetIds(component(context, voice)).contains(id)
  fun mouseComponent(context: Context) = ComponentName(context, MouseControlWidgetProvider::class.java)
  fun mouseExists(context: Context, id: Int) = id > 0 &&
    AppWidgetManager.getInstance(context).getAppWidgetIds(mouseComponent(context)).contains(id)
  fun renderMouse(context: Context, id: Int) {
    if (!mouseExists(context, id)) return
    val view = RemoteViews(context.packageName, R.layout.remote_mac_mouse_widget)
    val launch = Intent(context, FloatingMouseService::class.java).setAction(FloatingMouseService.TOGGLE)
      .setData(Uri.parse("remotemac-widget://mouse/$id")).putExtra("widgetId", id)
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    val pending = if (Build.VERSION.SDK_INT >= 26) PendingIntent.getForegroundService(context, id, launch, flags)
      else PendingIntent.getService(context, id, launch, flags)
    val visible = FloatingMouseService.isVisible()
    view.setOnClickPendingIntent(R.id.widget_mouse_icon, pending)
    view.setTextViewText(R.id.widget_mouse_icon, if (visible) "×" else "↖")
    view.setContentDescription(R.id.widget_mouse_icon, if (visible) "Mouse. Tap to hide floating trackpad controls."
      else "Mouse. Tap to show floating trackpad controls without opening Remote Mac.")
    AppWidgetManager.getInstance(context).updateAppWidget(id, view)
  }
  fun status(context: Context, id: Int, message: String) {
    prefs(context).edit().putString("status_$id", message.take(240)).apply()
    render(context, id, false)
    notifyResult(context, id, message)
  }
  fun notifyResult(context: Context, id: Int, message: String) {
    if (exists(context, id, false)) Toast.makeText(context, message.take(240), Toast.LENGTH_LONG).show()
  }
  fun render(context: Context, id: Int, voice: Boolean, options: Bundle? = null) {
    if (!exists(context, id, voice)) return
    val view = RemoteViews(context.packageName, if (voice) R.layout.remote_mac_voice_widget else R.layout.remote_mac_sound_widget)
    if (voice) {
      val launch = Intent(context, ControlWidgetVoiceService::class.java).setAction("com.remotemac.widgets.VOICE_TOGGLE")
        .setData(Uri.parse("remotemac-widget://voice/$id")).putExtra("widgetId", id)
      val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      val pending = if (Build.VERSION.SDK_INT >= 26) PendingIntent.getForegroundService(context, id, launch, flags)
        else PendingIntent.getService(context, id, launch, flags)
      view.setOnClickPendingIntent(R.id.widget_voice_mic, pending)
      val state = ControlWidgetVoiceService.state(id)
      view.setTextViewText(R.id.widget_voice_mic, when (state) { "listening" -> "■"; "processing" -> "…"; else -> "🎙" })
      view.setInt(R.id.widget_voice_mic, "setBackgroundResource", if (state == "listening") R.drawable.remote_mac_widget_listening else R.drawable.remote_mac_widget_center)
      view.setContentDescription(R.id.widget_voice_mic, when (state) {
        "listening" -> "Voice control is listening. Tap to cancel listening."
        "processing" -> "Voice command is processing. Tap to stop waiting; a sent Mac action may still run."
        else -> "Voice control. Tap to speak without opening Remote Mac."
      })
    } else {
      // Retire the launcher's gesture surface. Only the app-owned floating View handles spins.
      WidgetDialService.invalidateDocument(context, id)
      val launch = Intent(context, FloatingDialService::class.java).setAction(FloatingDialService.TOGGLE)
        .setData(Uri.parse("remotemac-widget://floating/$id")).putExtra("widgetId", id)
      val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      val pending = if (Build.VERSION.SDK_INT >= 26) PendingIntent.getForegroundService(context, id, launch, flags)
        else PendingIntent.getService(context, id, launch, flags)
      val visible = FloatingDialService.isVisible()
      view.setOnClickPendingIntent(R.id.widget_sound_icon, pending)
      view.setTextViewText(R.id.widget_sound_icon, if (visible) "×" else "♪")
      view.setContentDescription(R.id.widget_sound_icon, if (visible)
        "Sound and Light. Tap to hide the floating disc."
        else "Sound and Light. Tap to show the floating disc without opening Remote Mac.")
    }
    AppWidgetManager.getInstance(context).updateAppWidget(id, view)
  }
  fun delete(context: Context, id: Int) {
    val editor = prefs(context).edit()
    for (key in listOf("light", "status", "confirmed", "volume", "muted", "pending", "dialTapOnly")) editor.remove("${key}_$id")
    editor.apply()
  }
}

class VoiceControlWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) { ids.forEach { ControlWidgets.render(context, it, true) } }
  override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) { ControlWidgets.render(context, id, true, options) }
  override fun onDeleted(context: Context, ids: IntArray) { ids.forEach { ControlWidgetVoiceService.widgetDeleted(it); ControlWidgets.delete(context, it) } }
}

class SoundLightWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) { ids.forEach { ControlWidgets.render(context, it, false) } }
  override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) { ControlWidgets.render(context, id, false, options) }
  override fun onDeleted(context: Context, ids: IntArray) {
    ids.forEach {
      ControlWidgetActionService.widgetDeleted(it)
      WidgetDialService.widgetDeleted(it)
      FloatingDialService.widgetDeleted(it)
      WidgetDialService.invalidateDocument(context, it)
      ControlWidgets.delete(context, it)
    }
  }
}

class MouseControlWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) { ids.forEach { ControlWidgets.renderMouse(context, it) } }
  override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) { ControlWidgets.renderMouse(context, id) }
  override fun onDeleted(context: Context, ids: IntArray) { ids.forEach { FloatingMouseService.widgetDeleted(it); ControlWidgets.delete(context, it) } }
}
