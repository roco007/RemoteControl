package com.remotemac.widgets

import androidx.compose.remote.core.RemoteContext
import androidx.compose.remote.core.operations.ConditionalOperations
import androidx.compose.remote.core.operations.TextFromFloat
import androidx.compose.remote.core.operations.Utils
import androidx.compose.remote.core.operations.paint.PaintBundle
import androidx.compose.remote.creation.RemoteComposeWriter
import androidx.compose.remote.creation.Rc.FloatExpression.*
import androidx.compose.remote.creation.Rc.IntegerExpression.L_DIV
import androidx.compose.remote.creation.Rc.IntegerExpression.L_MOD
import androidx.compose.remote.creation.actions.Action
import androidx.compose.remote.creation.actions.HostAction
import androidx.compose.remote.creation.actions.ValueFloatChange
import androidx.compose.remote.creation.actions.ValueFloatExpressionChange
import androidx.compose.remote.creation.modifiers.RecordingModifier
import kotlin.math.cos
import kotlin.math.sin

/** API-six document construction, independent of Android so its real operation stream is testable. */
internal object RemoteComposeDialDocument {
  const val INPUT_ACTION_ID = 1

  fun write(writer: RemoteComposeWriter, control: String, ready: Boolean, status: String): ByteArray {
    require(control == "volume" || control == "brightness")
    fun f(vararg expression: Float) = writer.floatExpression(*expression)
    fun variable(initial: Float): Float = writer.reserveFloatVariable().also {
      writer.buffer.addFloat(Utils.idFromNan(it), initial)
    }
    fun literal(target: Float, value: Float) = ValueFloatChange(Utils.idFromNan(target), value)
    fun evaluate(target: Float, expression: Float) =
      ValueFloatExpressionChange(Utils.idFromNan(target), Utils.idFromNan(expression))
    fun run(vararg actions: Action) {
      writer.startRunActions()
      writer.addAction(*actions)
      writer.endRunActions()
    }
    fun condition(type: Byte, a: Float, b: Float, body: () -> Unit) {
      writer.conditionalOperations(type, a, b)
      body()
      writer.endConditionalOperations()
    }
    fun paint(color: Long, stroke: Float = 0f, textSize: Float = 12f) {
      writer.buffer.addPaint(PaintBundle().apply {
        setColor(color.toInt())
        setStyle(if (stroke == 0f) 0 else 1)
        setStrokeWidth(stroke)
        setTextSize(textSize)
      })
    }

    // Keep the root in real host coordinates. Document-level scaling gives V6 raw touches and
    // WINDOW_WIDTH different coordinate spaces after a launcher resize.
    // The writer constructor's default is unscaled; do not use the profile factory's SCALE mode.
    val side = f(RemoteContext.FLOAT_WINDOW_WIDTH, RemoteContext.FLOAT_WINDOW_HEIGHT, MIN, 1f, MAX)
    val scale = f(side, 300f, DIV)
    val offsetX = f(RemoteContext.FLOAT_WINDOW_WIDTH, side, SUB, 2f, DIV)
    val offsetY = f(RemoteContext.FLOAT_WINDOW_HEIGHT, side, SUB, 2f, DIV)
    val x = f(RemoteContext.FLOAT_TOUCH_POS_X, offsetX, SUB, scale, DIV)
    val y = f(RemoteContext.FLOAT_TOUCH_POS_Y, offsetY, SUB, scale, DIV)
    val phase = variable(-1f)
    val sequence = variable(0f)
    val stroke = variable(0f)
    val downX = variable(0f)
    val downY = variable(0f)
    val lastX = variable(-1000f)
    val lastY = variable(-1000f)
    val lastSent = variable(-1f)
    val nextSequence = f(sequence, 1f, ADD)
    val nextStroke = f(stroke, 1f, ADD)
    // Actions evaluate only their immediate expression. Re-evaluate raw coordinates on DOWN;
    // an extra f(x) indirection would retain the preceding frame's cursor position.
    val copyX = x
    val copyY = y
    val now = f(RemoteContext.FLOAT_ANIMATION_TIME)
    val elapsed = f(now, lastSent, SUB)
    val changed = f(x, lastX, SUB, ABS, y, lastY, SUB, ABS, ADD)
    val touchAge = f(now, RemoteContext.FLOAT_TOUCH_EVENT_TIME, SUB)
    val nextPhase = f(1f, -1f, phase, 1f, SUB, IFELSE)

    // Integer arithmetic BEFORE conversion avoids epoch-second precision loss.
    val epochDay = writer.asFloatId(writer.integerExpression(RemoteContext.INT_EPOCH_SECOND, 86400L, L_DIV))
    val second = writer.asFloatId(writer.integerExpression(RemoteContext.INT_EPOCH_SECOND, 86400L, L_MOD))
    // CONTINUOUS_SEC schedules continuous paint in V6. Only a bounded ready document uses it.
    // Idle documents have whole-second admission for connect/mode only and do not poll the clock.
    val secondsOfDay = if (ready) f(second, RemoteContext.FLOAT_CONTINUOUS_SEC, 1f, MOD, ADD) else f(second)

    val modifier = RecordingModifier().fillMaxSize().componentId(10)
      .onTouchDown(literal(phase, 0f), evaluate(stroke, nextStroke),
        evaluate(downX, copyX), evaluate(downY, copyY))
      .onTouchUp(literal(phase, 2f))
      .onTouchCancel(literal(phase, 3f))
    fun positive(value: Float) = f(0f, 1f, value, IFELSE)
    val active = positive(f(phase, 1f, ADD))
    val lifecycle = positive(f(phase, 1f, SUB, ABS))
    val moved = positive(f(changed, 0.1f, SUB))
    val movePhase = f(1f, lifecycle, SUB)
    val fresh = f(positive(f(touchAge, 0.0001f, ADD)), positive(f(0.2501f, touchAge, SUB)), MUL)
    val due = positive(f(elapsed, 0.0399f, SUB))
    val cancel = if (ready) f(active, lifecycle, moved, MAX, MUL,
      positive(f(touchAge, 0.25f, SUB)), MUL) else f(0f)
    val emit = f(active, lifecycle,
      if (ready) f(movePhase, moved, MUL, due, MUL, fresh, MUL) else 0f,
      MAX, MUL, cancel, MAX)

    writer.root {
      writer.startCanvas(modifier)
      // Android16 does not refresh nested conditional children when an outer predicate is stable.
      // Flat predicates and canvas-level metadata operations are required for real live movement.
      condition(ConditionalOperations.TYPE_EQ, cancel, 1f) { run(literal(phase, 3f)) }
      val values = listOf(phase, nextSequence, stroke, x, y, downX, downY, epochDay, secondsOfDay)
      val parts = values.mapIndexed { index, value ->
        writer.createTextFromFloat(value, 8, if (index in 3..6 || index == 8) 3 else 0,
          TextFromFloat.PAD_PRE_NONE or TextFromFloat.PAD_AFTER_NONE)
      }
      val comma = writer.addText(",")
      val metadata = parts.drop(1).fold(parts.first()) { acc, text ->
        writer.textMerge(writer.textMerge(acc, comma), text)
      }
      condition(ConditionalOperations.TYPE_EQ, emit, 1f) {
        run(HostAction(INPUT_ACTION_ID, metadata), evaluate(sequence, nextSequence),
          evaluate(lastX, copyX), evaluate(lastY, copyY), evaluate(lastSent, now), evaluate(phase, nextPhase))
      }

      writer.save()
      writer.translate(offsetX, offsetY)
      writer.scale(scale, scale)
      paint(0xFF1C201C)
      writer.drawCircle(150f, 150f, 133f)
      paint(0xFF3D423B, 1f)
      writer.drawCircle(150f, 150f, 105f)
      for (index in 0 until 48) {
        val angle = index * Math.PI / 24.0
        val major = index % 4 == 0
        paint(if (major) 0xFFB8BDB2 else 0xFF747A70, if (major) 2f else 1.4f)
        val inner = if (major) 115f else 119f
        writer.drawLine(150f + cos(angle).toFloat() * inner, 150f + sin(angle).toFloat() * inner,
          150f + cos(angle).toFloat() * 126f, 150f + sin(angle).toFloat() * 126f)
      }
      paint(0xFFDCE5D5)
      writer.drawCircle(150f, 150f, 54f)
      paint(0xFF52594E, textSize = 18f)
      writer.drawTextAnchored(if (control == "volume") "♪" else "☼", 150f, 118f, 0f, 0f, 0)
      paint(0xFF1C201C, textSize = 23f)
      writer.drawTextAnchored(if (control == "volume") "Sound" else "Light", 150f, 144f, 0f, 0f, 0)
      paint(0xFF52594E, textSize = 10f)
      writer.drawTextAnchored(if (control == "volume") "tap to switch" else "Mac display", 150f, 167f, 0f, 0f, 0)
      if (ready) {
        // Marker follows real circular motion; it never represents an invented Mac level.
        val angle = f(y, 150f, SUB, x, 150f, SUB, ATAN2)
        val markerX = f(angle, COS, 105f, MUL, 150f, ADD)
        val markerY = f(angle, SIN, 105f, MUL, 150f, ADD)
        val markerRadius = f(0f, 4f, phase, 1f, ADD, IFELSE)
        paint(0xFFDCE5D5)
        writer.drawCircle(markerX, markerY, markerRadius)
      }
      paint(0xFFDCE5D5, textSize = 14f)
      writer.drawTextAnchored("Give it a spin.", 150f, 11f, 0f, 0f, 0)
      paint(0xFF9B9F96, textSize = 9f)
      writer.drawTextAnchored("LESS   ↶                       ↷   MORE", 150f, 282f, 0f, 0f, 0)
      writer.drawTextAnchored(status.take(52), 150f, 296f, 0f, 0f, 0)
      writer.restore()
      writer.endCanvas()
    }
    return writer.encodeToByteArray()
  }
}
