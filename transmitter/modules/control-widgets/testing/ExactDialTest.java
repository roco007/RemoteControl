package com.remotemac.widgets;
import com.android.internal.widget.remotecompose.core.RemoteContext;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
public final class ExactDialTest {
  static Path readyBytes, idleBytes;
  static final long BASE=1_800_000_000_125L;
  static void check(boolean value,String message) { if(!value) throw new AssertionError(message); }
  static RemoteComposeHostContext host(boolean ready,int width,int height) throws Exception {
    RemoteComposeHostContext c=new RemoteComposeHostContext(width,height);
    c.setTime(BASE,1f); c.load(Files.readAllBytes(ready?readyBytes:idleBytes));
    c.setTime(BASE,1f); c.paint(); check(c.metadata.isEmpty(),"initial paint: "+c.metadata); return c;
  }
  static void time(RemoteComposeHostContext c,int ms,boolean touch) { c.setTime(BASE+ms,1f+ms/1000f); if(touch)c.loadFloat(RemoteContext.ID_TOUCH_EVENT_TIME,1f+ms/1000f); }
  static double[] last(RemoteComposeHostContext c) { return Arrays.stream(c.metadata.get(c.metadata.size()-1).split(",")).mapToDouble(Double::parseDouble).toArray(); }
  static void phase(RemoteComposeHostContext c,int expected) { check(last(c)[0]==expected,"phase expected "+expected+": "+c.metadata); }
  public static void main(String[] args) throws Exception {
    check(args.length==2,"Pass the newly generated ready and idle document paths");
    readyBytes=Path.of(args[0]); idleBytes=Path.of(args[1]);
    RemoteComposeHostContext c=host(true,300,300); time(c,0,true); c.getDocument().touchDown(c,250,150);c.paint();
    check(Arrays.equals(Arrays.copyOf(last(c),7),new double[]{0,1,1,250,150,250,150}),"DOWN metadata "+c.metadata);
    time(c,10,true);c.getDocument().touchDrag(c,240,170);c.paint();check(c.metadata.size()==1,"unthrottled");
    time(c,50,true);c.getDocument().touchDrag(c,220,200);c.paint();
    check(Arrays.equals(Arrays.copyOf(last(c),7),new double[]{1,2,1,220,200,250,150}),"MOVE metadata "+c.metadata);
    time(c,100,false);c.paint();check(c.metadata.size()==2,"stationary replay");
    time(c,110,true);c.getDocument().touchUp(c,220,200,0,0);c.paint();phase(c,2);
    time(c,150,false);c.paint();check(c.metadata.size()==3,"UP replay");
    time(c,200,true);c.getDocument().touchDown(c,100,200);c.paint();check(last(c)[5]==100&&last(c)[6]==200,"second DOWN cached previous coordinates");
    RemoteComposeHostContext tap=host(true,300,300);time(tap,0,true);tap.getDocument().touchDown(tap,150,150);tap.getDocument().touchUp(tap,152,151,0,0);tap.paint();
    check(Arrays.equals(Arrays.copyOf(last(tap),7),new double[]{2,1,1,152,151,150,150}),"coalesced tap "+tap.metadata);
    RemoteComposeHostContext stale=host(true,300,300);time(stale,0,true);stale.getDocument().touchDown(stale,250,150);stale.paint();time(stale,10,true);stale.getDocument().touchDrag(stale,200,220);time(stale,500,false);stale.paint();phase(stale,3);
    int count=stale.metadata.size();time(stale,510,true);stale.getDocument().touchDrag(stale,150,250);stale.paint();check(stale.metadata.size()==count,"fresh MOVE revived canceled stroke");
    RemoteComposeHostContext delayedDown=host(true,300,300);time(delayedDown,0,true);delayedDown.getDocument().touchDown(delayedDown,250,150);time(delayedDown,500,false);delayedDown.paint();phase(delayedDown,3);
    RemoteComposeHostContext delayedUp=host(true,300,300);time(delayedUp,0,true);delayedUp.getDocument().touchDown(delayedUp,150,150);delayedUp.getDocument().touchUp(delayedUp,151,150,0,0);time(delayedUp,500,false);delayedUp.paint();phase(delayedUp,3);
    RemoteComposeHostContext cancel=host(true,300,300);time(cancel,0,true);cancel.getDocument().touchDown(cancel,250,150);cancel.paint();time(cancel,50,true);cancel.getDocument().touchCancel(cancel,250,150,0,0);cancel.paint();phase(cancel,3);
    RemoteComposeHostContext resized=host(true,600,450);time(resized,0,true);resized.getDocument().touchDown(resized,450,225);resized.paint();check(Arrays.equals(Arrays.copyOf(last(resized),7),new double[]{0,1,1,250,150,250,150}),"resize "+resized.metadata);
    RemoteComposeHostContext idle=host(false,300,300);time(idle,750,true);idle.getDocument().touchDown(idle,250,150);idle.paint();phase(idle,0);time(idle,800,true);idle.getDocument().touchDrag(idle,220,200);idle.paint();check(idle.metadata.size()==1,"idle MOVE");
    WidgetDialInputPolicy policy=new WidgetDialInputPolicy();
    WidgetDialInput down=policy.accept(c.metadata.get(0),BASE,true,false);
    check(down!=null&&down.getSteps()==0,"Native policy rejected real DOWN: "+c.metadata.get(0));
    WidgetDialInput move=policy.accept(c.metadata.get(1),BASE+50,true,false);
    check(move!=null&&move.getSteps()>0&&move.getSteps()<=16,"Native policy rejected real MOVE: "+c.metadata.get(1));
    System.out.println("Exact Android16 core: V6 decode, initial silence, live/throttled movement, fresh second DOWN, coalesced tap, stale DOWN/MOVE/UP cancel, canceled-stroke non-revival, explicit cancel, resize, idle silence, and actual metadata-to-native-policy movement all passed.");
  }
}
