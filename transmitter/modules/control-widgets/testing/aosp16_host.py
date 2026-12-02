"""Adapt only our test host to the older AOSP API; platform implementation stays unchanged."""
import re


def generate(source, base):
    base.mkdir(parents=True, exist_ok=True)
    for package,name in [('android.annotation','NonNull'),('android.annotation','Nullable'),('com.android.internal.annotations','VisibleForTesting')]:
     d=base / package.replace('.','/'); d.mkdir(parents=True,exist_ok=True)
     (d/(name+'.java')).write_text('package '+package+'; import java.lang.annotation.*; @Target({ElementType.TYPE_USE,ElementType.TYPE,ElementType.METHOD,ElementType.FIELD,ElementType.PARAMETER,ElementType.CONSTRUCTOR,ElementType.LOCAL_VARIABLE}) public @interface '+name+' {}')
    s=source.read_text()
    s=s.replace('androidx.compose.remote.core','com.android.internal.widget.remotecompose.core').replace('RcPlatformServices','Platform').replace('import com.android.internal.widget.remotecompose.core.RemoteClock;','import com.android.internal.widget.remotecompose.core.TimeVariables;\nimport com.android.internal.widget.remotecompose.core.RemoteComposeState;')
    s=s.replace('@Override ', '').replace('super(clock);','super();').replace('mWidth = mViewportWidth = width;','mWidth = width;').replace('mHeight = mViewportHeight = height;','mHeight = height;')
    s=s.replace('new CoreDocument(clock)','new CoreDocument()').replace('new RemoteComposeBuffer(6)','new RemoteComposeBuffer(new RemoteComposeState())')
    s=s.replace('        document.initializeContext(this);','''        document.mTimeVariables = new TimeVariables() {
                public void updateTime(RemoteContext context) {
                    super.updateTime(context, ZoneOffset.UTC, java.time.LocalDateTime.ofInstant(Instant.ofEpochMilli(clock.epochMillis), ZoneOffset.UTC));
                }
            };
            document.initializeContext(this);''')
    s=s.replace('loadPathData(int id, int winding, float[] data)','loadPathData(int id, float[] data)').replace(' mRemoteComposeState.putPathWinding(id, winding);','')
    s=s.replace('getDocument().getFloatExpressions().put(id, expression);','/* CoreDocument indexes expressions during inflation. */')
    s=s.replace('return mRemoteComposeState.getListeners(id);','return null;').replace('mRemoteComposeState.getOpsToUpdate(this, clock.millis())','mRemoteComposeState.getOpsToUpdate(this)').replace('mRemoteComposeState.markVariableDirty(id);','')
    s=re.sub(r'    public static final class MutableClock.*?\n    private static final class RecordingPaint', '''    public static final class MutableClock {
            public long epochMillis = 1_728_000_100_000L;
            public long monotonicNanos;
        }
    
        private static final class RecordingPaint''',s,flags=re.S)
    s=re.sub(r'public Platform.ComputedTextLayout layoutComplexText\(.*?\{ throw new UnsupportedOperationException\("Complex text layout is not modeled"\); \}', 'public Platform.ComputedTextLayout layoutComplexText(int id, int start, int end, int align, int overflow, int maxLines, float maxWidth, int flags) { throw new UnsupportedOperationException("Complex text layout is not modeled"); }',s,flags=re.S)
    (base/'RemoteComposeHostContext.java').write_text(s)
