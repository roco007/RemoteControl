package com.remotemac.widgets;

import androidx.compose.remote.core.CoreDocument;
import androidx.compose.remote.core.PaintContext;
import androidx.compose.remote.core.RcPlatformServices;
import androidx.compose.remote.core.RemoteClock;
import androidx.compose.remote.core.RemoteComposeBuffer;
import androidx.compose.remote.core.RemoteContext;
import androidx.compose.remote.core.VariableSupport;
import androidx.compose.remote.core.operations.FloatExpression;
import androidx.compose.remote.core.operations.ShaderData;
import androidx.compose.remote.core.operations.Theme;
import androidx.compose.remote.core.operations.paint.PaintBundle;
import androidx.compose.remote.core.operations.utilities.ArrayAccess;
import androidx.compose.remote.core.operations.utilities.DataMap;
import java.io.ByteArrayInputStream;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** JVM test host: the real CoreDocument evaluates touch/actions; drawing is recorded, not rendered. */
public final class RemoteComposeHostContext extends RemoteContext {
    public final MutableClock clock;
    public final List<String> metadata = new ArrayList<>();
    public final List<Integer> actionIds = new ArrayList<>();
    public final List<String> geometry = new ArrayList<>();
    private final Map<String, Integer> names = new HashMap<>();

    public RemoteComposeHostContext() { this(300, 300); }
    public RemoteComposeHostContext(int width, int height) { this(new MutableClock(), width, height); }
    private RemoteComposeHostContext(MutableClock clock, int width, int height) {
        super(clock);
        this.clock = clock;
        mWidth = mViewportWidth = width;
        mHeight = mViewportHeight = height;
        setDensity(1);
        setPaintContext(new RecordingPaint(this));
    }
    public void setTime(long epochMillis, float animationSeconds) {
        clock.epochMillis = epochMillis;
        clock.monotonicNanos = (long) (animationSeconds * 1_000_000_000d);
        currentTime = epochMillis;
        setAnimationTime(animationSeconds);
        loadFloat(ID_ANIMATION_TIME, animationSeconds);
        // Do not refresh the document's time variables here: real host touch/paint
        // order must determine when expressions see them, including stale frames.
    }
    public CoreDocument load(byte[] bytes) {
        CoreDocument document = new CoreDocument(clock);
        RemoteComposeBuffer buffer = new RemoteComposeBuffer(6);
        RemoteComposeBuffer.read(new ByteArrayInputStream(bytes), buffer);
        document.initFromBuffer(buffer);
        document.initializeContext(this);
        return document;
    }
    public void paint() { getDocument().paint(this, Theme.UNSPECIFIED); }
    @Override public void loadPathData(int id, int winding, float[] data) { mRemoteComposeState.putPathData(id, data); mRemoteComposeState.putPathWinding(id, winding); }
    @Override public float[] getPathData(int id) { return mRemoteComposeState.getPathData(id); }
    @Override public void loadVariableName(String name, int id, int type) { names.put(name, id); }
    private int named(String name) { Integer id = names.get(name); if (id == null) throw new IllegalArgumentException("Unknown test variable: " + name); return id; }
    @Override public void loadColor(int id, int value) { mRemoteComposeState.updateColor(id, value); }
    @Override public void setNamedColorOverride(String name, int value) { mRemoteComposeState.overrideColor(named(name), value); }
    @Override public void setNamedStringOverride(String name, String value) { mRemoteComposeState.overrideData(named(name), value); }
    @Override public void clearNamedStringOverride(String name) { mRemoteComposeState.clearDataOverride(named(name)); }
    @Override public void setNamedBooleanOverride(String name, boolean value) { mRemoteComposeState.overrideInteger(named(name), value ? 1 : 0); }
    @Override public void clearNamedBooleanOverride(String name) { mRemoteComposeState.clearIntegerOverride(named(name)); }
    @Override public void setNamedIntegerOverride(String name, int value) { mRemoteComposeState.overrideInteger(named(name), value); }
    @Override public void clearNamedIntegerOverride(String name) { mRemoteComposeState.clearIntegerOverride(named(name)); }
    @Override public void setNamedFloatOverride(String name, float value) { mRemoteComposeState.overrideFloat(named(name), value); }
    @Override public void clearNamedFloatOverride(String name) { mRemoteComposeState.clearFloatOverride(named(name)); }
    @Override public void setNamedLong(String name, long value) { mRemoteComposeState.updateObject(named(name), value); }
    @Override public void setNamedDataOverride(String name, Object value) { mRemoteComposeState.overrideData(named(name), value); }
    @Override public void clearNamedDataOverride(String name) { mRemoteComposeState.clearDataOverride(named(name)); }
    @Override public void addCollection(int id, ArrayAccess collection) { mRemoteComposeState.addCollection(id, collection); }
    @Override public void putDataMap(int id, DataMap map) { mRemoteComposeState.putDataMap(id, map); }
    @Override public DataMap getDataMap(int id) { return mRemoteComposeState.getDataMap(id); }
    @Override public void runAction(int id, String value) { actionIds.add(id); metadata.add(value); }
    @Override public void runNamedAction(int id, Object value) { throw new UnsupportedOperationException("Unexpected named host action"); }
    @Override public void putObject(int id, Object value) { mRemoteComposeState.updateObject(id, value); }
    @Override public Object getObject(int id) { return mRemoteComposeState.getObject(id); }
    @Override public void hapticEffect(int type) {}
    @Override public void loadBitmap(int id, short encoding, short type, int width, int height, byte[] bytes) { mRemoteComposeState.cacheData(id, bytes); }
    @Override public void loadText(int id, String text) { mRemoteComposeState.updateData(id, text); }
    @Override public String getText(int id) { return (String) mRemoteComposeState.getFromId(id); }
    @Override public void loadFloat(int id, float value) { mRemoteComposeState.updateFloat(id, value); }
    @Override public void overrideFloat(int id, float value) { mRemoteComposeState.overrideFloat(id, value); }
    @Override public void loadInteger(int id, int value) { mRemoteComposeState.updateInteger(id, value); }
    @Override public void overrideInteger(int id, int value) { mRemoteComposeState.overrideInteger(id, value); }
    @Override public void overrideText(int id, int valueId) { mRemoteComposeState.overrideData(id, getText(valueId)); }
    @Override public void loadAnimatedFloat(int id, FloatExpression expression) { getDocument().getFloatExpressions().put(id, expression); }
    @Override public void loadShader(int id, ShaderData value) { mRemoteComposeState.updateData(id, value); }
    @Override public float getFloat(int id) { return mRemoteComposeState.getFloat(id); }
    @Override public int getInteger(int id) { return mRemoteComposeState.getInteger(id); }
    @Override public long getLong(int id) { Object value = getObject(id); return value instanceof Number ? ((Number) value).longValue() : 0; }
    @Override public int getColor(int id) { return mRemoteComposeState.getColor(id); }
    @Override public void listensTo(int id, VariableSupport listener) { mRemoteComposeState.listenToVar(id, listener); }
    @Override public ArrayList<VariableSupport> getListeners(int id) { return mRemoteComposeState.getListeners(id); }
    @Override public int updateOps() { return mRemoteComposeState.getOpsToUpdate(this, clock.millis()); }
    @Override public ShaderData getShader(int id) { return (ShaderData) mRemoteComposeState.getFromId(id); }
    @Override public void markVariableDirty(int id) { mRemoteComposeState.markVariableDirty(id); }
    @Override public void addClickArea(int id, int descriptionId, float left, float top, float right, float bottom, int metadataId) {
        getDocument().addClickArea(id, getText(descriptionId), left, top, right, bottom, getText(metadataId));
    }

    public static final class MutableClock implements RemoteClock {
        public long epochMillis = 1_728_000_100_000L;
        public long monotonicNanos;
        @Override public long millis() { return epochMillis; }
        @Override public long nanoTime() { return monotonicNanos; }
        @Override public String getZoneId() { return "UTC"; }
        @Override public TimeSnapshot snapshot(Long requestedMillis) {
            long time = requestedMillis == null ? epochMillis : requestedMillis;
            ZonedDateTime utc = Instant.ofEpochMilli(time).atZone(ZoneOffset.UTC);
            return new TimeSnapshot() {
                @Override public long getMillis() { return time; }
                @Override public int getYear() { return utc.getYear(); }
                @Override public int getMonth() { return utc.getMonthValue(); }
                @Override public int getDayOfMonth() { return utc.getDayOfMonth(); }
                @Override public int getDayOfYear() { return utc.getDayOfYear(); }
                @Override public int getHour() { return utc.getHour(); }
                @Override public int getMinute() { return utc.getMinute(); }
                @Override public int getSecond() { return utc.getSecond(); }
                @Override public int getMillisOfSecond() { return utc.getNano() / 1_000_000; }
                @Override public int getDayOfWeek() { return utc.getDayOfWeek().getValue(); }
                @Override public int getOffsetSeconds() { return 0; }
            };
        }
    }

    private static final class RecordingPaint extends PaintContext {
        private final RemoteComposeHostContext host;
        RecordingPaint(RemoteComposeHostContext host) { super(host); this.host = host; }
        private void shape(String name, float... values) { host.geometry.add(name + java.util.Arrays.toString(values)); }
        @Override public void drawBitmap(int imageId, int sl, int st, int sr, int sb, int dl, int dt, int dr, int db, int description) {}
        @Override public void drawBitmap(int id, float left, float top, float right, float bottom) {}
        @Override public void scale(float x, float y) {}
        @Override public void translate(float x, float y) {}
        @Override public void drawArc(float l, float t, float r, float b, float start, float sweep) { shape("arc", l,t,r,b,start,sweep); }
        @Override public void drawSector(float l, float t, float r, float b, float start, float sweep) { shape("sector", l,t,r,b,start,sweep); }
        @Override public void drawCircle(float x, float y, float radius) { shape("circle", x,y,radius); }
        @Override public void drawLine(float x1, float y1, float x2, float y2) { shape("line", x1,y1,x2,y2); }
        @Override public void drawOval(float l, float t, float r, float b) { shape("oval", l,t,r,b); }
        @Override public void drawPath(int id, float start, float end) {}
        @Override public void drawRect(float l, float t, float r, float b) { shape("rect", l,t,r,b); }
        @Override public void drawRoundRect(float l, float t, float r, float b, float rx, float ry) { shape("roundRect", l,t,r,b,rx,ry); }
        @Override public void savePaint() {}
        @Override public void restorePaint() {}
        @Override public void replacePaint(PaintBundle paint) {}
        @Override public void drawTextOnPath(int text, int path, float horizontal, float vertical) {}
        @Override public void getTextBounds(int id, int start, int end, int flags, float[] bounds) {
            String text = host.getText(id);
            int length = text == null ? 0 : Math.max(0, (end < 0 ? text.length() : Math.min(end, text.length())) - start);
            bounds[0] = 0; bounds[1] = -12; bounds[2] = length * 8; bounds[3] = 4;
        }
        @Override public RcPlatformServices.ComputedTextLayout layoutComplexText(int id, int start, int end, int align, int overflow, int maxLines,
                float maxWidth, float maxHeight, float spacing, float lineAdd, float lineMultiplier, int strategy, int hyphenation, int justification,
                boolean underline, boolean strikethrough, int flags) { throw new UnsupportedOperationException("Complex text layout is not modeled"); }
        @Override public void drawTextRun(int id, int start, int end, int contextStart, int contextEnd, float x, float y, boolean rtl) { shape("text", id,x,y); }
        @Override public void drawComplexText(RcPlatformServices.ComputedTextLayout layout) { throw new UnsupportedOperationException("Complex text drawing is not modeled"); }
        @Override public void drawTweenPath(int first, int second, float tween, float start, float end) {}
        @Override public void tweenPath(int out, int first, int second, float tween) {}
        @Override public void combinePath(int out, int first, int second, byte operation) {}
        @Override public void applyPaint(PaintBundle paint) {}
        @Override public void matrixScale(float x, float y, float cx, float cy) {}
        @Override public void matrixTranslate(float x, float y) {}
        @Override public void matrixSkew(float x, float y) {}
        @Override public void matrixRotate(float angle, float x, float y) {}
        @Override public void matrixSave() {}
        @Override public void matrixRestore() {}
        @Override public void clipRect(float l, float t, float r, float b) {}
        @Override public void clipPath(int id, int operation) {}
        @Override public void roundedClipRect(float width, float height, float topStart, float topEnd, float bottomStart, float bottomEnd) {}
        @Override public void reset() {}
        @Override public void startGraphicsLayer(int width, int height) {}
        @Override public void setGraphicsLayer(HashMap<Integer, Object> attributes) {}
        @Override public void endGraphicsLayer() {}
        @Override public String getText(int id) { return host.getText(id); }
        @Override public void matrixFromPath(int id, float fraction, float offset, int flags) {}
        @Override public void drawToBitmap(int id, int mode, int color) {}
    }
}
