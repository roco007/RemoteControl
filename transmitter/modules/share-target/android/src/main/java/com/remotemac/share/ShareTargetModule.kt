package com.remotemac.share

import android.content.Intent
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Captures the shared URL from an ACTION_SEND intent and exposes it to JS.
 *
 * The JS layer calls [getInitialSharedUrl] once on mount to drain any pending
 * share intent (whether the app was launched cold or brought forward via
 * singleTask / onNewIntent).  The module stores at most one pending URL; it is
 * cleared after the first successful read so the same share is never replayed.
 */
class ShareTargetModule : Module() {
  private var pendingUrl: String? = null
  private var pendingCaller: String? = null

  override fun definition() = ModuleDefinition {
    Name("ShareTarget")
    Events("onSharedUrl")

    // Drain the pending share intent from JS (called once on app mount).
    AsyncFunction("getInitialSharedUrl") { promise: Promise ->
      val url = pendingUrl
      pendingUrl = null
      val caller = pendingCaller
      pendingCaller = null
      if (url != null) {
        promise.resolve(mapOf("url" to url, "callerPackage" to caller))
      } else {
        promise.resolve(null)
      }
    }.runOnQueue(Queues.MAIN)

    // Fired when the already-running app is brought to the foreground by a new share.
    OnNewIntent { intent ->
      captureIntent(intent)
      if (pendingUrl != null) sendEvent("onSharedUrl", emptyMap<String, Any>())
    }

    // Fired on cold-start — read the launch intent from the current activity.
    OnCreate {
      val activity = appContext.currentActivity ?: return@OnCreate
      captureIntent(activity.intent)
    }
  }

  private fun captureIntent(intent: Intent?) {
    if (intent?.action != Intent.ACTION_SEND) return
    if (intent.type != "text/plain") return
    val text = intent.getStringExtra(Intent.EXTRA_TEXT) ?: return
    pendingUrl = text
    // Best-effort: derive caller package from the activity referrer URI host.
    pendingCaller = try {
      appContext.currentActivity?.referrer?.host
    } catch (_: Exception) { null }
  }
}

