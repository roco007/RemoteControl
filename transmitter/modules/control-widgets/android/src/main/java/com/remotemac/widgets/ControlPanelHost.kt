package com.remotemac.widgets

import android.app.Service
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View

/** The service owns the connection; this exact, temporary host owns only its visible View. */
internal interface ControlPanelHost {
  val context: Context
  val lease: ControlPanelHostLease
  fun available(): Boolean
  fun attach(view: View): Boolean
  fun detach(view: View)
  fun closed(message: String)
  fun usable() = lease.usable(lease.id, available())
}

/** Intent extras grant nothing: only a live in-process Activity can issue a host request. */
internal object ControlPanelHosts {
  const val SHOW = "com.remotemac.widgets.SHOW_CONTROL_PANEL_HOST"
  private val main = Handler(Looper.getMainLooper())
  private val pending = mutableMapOf<String, ControlPanelHost>()
  fun show(host: ControlPanelHost, service: Class<out Service>): Boolean {
    if (!host.available() || pending.size >= 8) return false
    val id = host.lease.id
    if (pending.containsKey(id)) return false
    pending[id] = host
    main.postDelayed({
      pending.remove(id)?.let { expired ->
        expired.lease.revoke(id); expired.closed("Could not open controls. Try again.")
      }
    }, ControlPanelHostLease.REQUEST_TTL_MS)
    val intent = Intent(host.context, service).setAction(SHOW)
      .setData(Uri.parse("remotemac-lock-host://$id")).putExtra("hostId", id)
    try {
      if (Build.VERSION.SDK_INT >= 26) host.context.startForegroundService(intent) else host.context.startService(intent)
    } catch (_: Exception) { pending.remove(id); host.lease.revoke(id); return false }
    return true
  }
  fun take(intent: Intent, mode: String, redelivery: Boolean): ControlPanelHost? {
    if (redelivery || intent.action != SHOW) return null
    val id = intent.getStringExtra("hostId") ?: return null
    if (intent.dataString != "remotemac-lock-host://$id") return null
    val host = pending[id] ?: return null
    if (host.lease.mode != mode) return null
    pending.remove(id)
    return if (host.lease.admit(id, mode, SystemClock.elapsedRealtime(), host.available())) host
      else { host.lease.revoke(id); host.closed("Controls are no longer visible."); null }
  }
  fun cancel(id: String) { pending.remove(id)?.lease?.revoke(id) }
  fun cancelMode(mode: String, message: String) {
    pending.values.filter { it.lease.mode == mode }.toList().forEach {
      pending.remove(it.lease.id); it.lease.revoke(it.lease.id); it.closed(message)
    }
  }
}
