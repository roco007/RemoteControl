package com.remotemac.nfc

import android.content.Context
import android.nfc.NfcManager
import android.nfc.Tag
import android.os.Handler
import android.os.Looper
import android.util.Log
import java.util.UUID

/** Foreground reader and transparent dispatcher share one physical-presentation gate. */
internal object NfcPhysicalScans {
  private val main = Handler(Looper.getMainLooper())
  private val gate = NfcScanGate()
  fun read(context: Context, tag: Tag, source: String, explicit: Boolean = false): Map<String, Any>? {
    check(Looper.myLooper() == Looper.getMainLooper()) { "NFC scan admission must run on the main thread." }
    val serial = NfcScanGate.serial(tag.id) ?: return null
    val observation = gate.observe(serial)
    val adapter = (context.applicationContext.getSystemService(Context.NFC_SERVICE) as? NfcManager)?.defaultAdapter
    val monitoring = runCatching { adapter?.ignore(tag, 1500, { gate.removed(observation.presentation) }, main) == true }.getOrDefault(false)
    if (!monitoring) Log.i("RemoteMacNFC", "[NFC] Awaiting confirmed tag removal")
    if (!explicit && !observation.accepted) return null
    Log.i("RemoteMacNFC", "[NFC] Tag detected")
    return mapOf("serialId" to serial, "scanId" to UUID.randomUUID().toString(), "source" to source, "detectedAt" to System.currentTimeMillis())
  }
}
