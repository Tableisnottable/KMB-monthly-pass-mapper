package org.transitcompass.app;

import android.app.*;
import android.content.*;
import android.location.*;
import android.os.*;
import org.json.*;

public final class NavigationService extends Service implements LocationListener {
    static final String UPDATE = "org.transitcompass.app.NAVIGATION_UPDATE";
    static JSONObject latest;
    private static final int NOTIFICATION = 1;
    private NavigationSession session;
    private LocationManager locations;
    private boolean listening;
    private int remindedRide = -1;

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || "stop".equals(intent.getAction())) {
            if (intent != null && session != null && !session.id.equals(intent.getStringExtra("id"))) return START_NOT_STICKY;
            if (session != null) publish("stopped");
            stopSelf();
            return START_NOT_STICKY;
        }
        if ("move".equals(intent.getAction())) {
            if (session != null && session.id.equals(intent.getStringExtra("id")) && session.moveTo(intent.getIntExtra("index", -1), intent.getIntExtra("expected", -1))) update();
            return START_NOT_STICKY;
        }
        try {
            session = new NavigationSession(new JSONObject(intent.getStringExtra("session")));
            remindedRide = -1;
            getSystemService(NotificationManager.class).cancel(2);
            getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel("go", "GO navigation", NotificationManager.IMPORTANCE_LOW));
            getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel("stops", "Alighting reminders", NotificationManager.IMPORTANCE_DEFAULT));
            startForeground(NOTIFICATION, notification());
            if (!listening) {
                locations = getSystemService(LocationManager.class);
                locations.requestLocationUpdates(LocationManager.GPS_PROVIDER, 2000, 0, this);
                listening = true;
            }
            publish("running");
        } catch (JSONException | RuntimeException error) {
            if (session != null) publish("unavailable");
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    private PendingIntent openApp() {
        return PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE);
    }

    private Notification notification() {
        Intent stopIntent = new Intent(this, NavigationService.class).setAction("stop").putExtra("id", session.id);
        PendingIntent stop = PendingIntent.getService(this, 1, stopIntent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new Notification.Builder(this, "go").setSmallIcon(android.R.drawable.ic_dialog_map)
            .setContentTitle("Transit Compass · GO").setContentText(session.instruction())
            .setStyle(new Notification.BigTextStyle().bigText(session.instruction())).setContentIntent(openApp())
            .setOngoing(true).setOnlyAlertOnce(true).setVisibility(Notification.VISIBILITY_PRIVATE)
            .addAction(new Notification.Action.Builder(null, session.english ? "End navigation" : "結束導航", stop).build()).build();
    }

    @Override public void onLocationChanged(Location location) {
        if (session == null || session.arrived()) return;
        int ride = session.index;
        boolean riding = "ride".equals(session.kind());
        boolean advanced = session.accept(location, System.currentTimeMillis());
        if (riding && remindedRide != ride && (session.nearStop || (advanced && "alight".equals(session.kind())))) {
            remindedRide = ride;
            getSystemService(NotificationManager.class).notify(2, new Notification.Builder(this, "stops")
                .setSmallIcon(android.R.drawable.ic_dialog_map).setContentTitle(session.english ? "Prepare to alight" : "準備落車")
                .setContentText(session.instruction()).setContentIntent(openApp()).setAutoCancel(true)
                .setVisibility(Notification.VISIBILITY_PRIVATE).build());
        }
        if (advanced) update();
        else publish("running");
    }

    private void update() {
        publish(session.arrived() ? "arrived" : "running");
        if (session.arrived()) stopSelf();
        else getSystemService(NotificationManager.class).notify(NOTIFICATION, notification());
    }

    private void publish(String status) {
        try {
            JSONObject data = new JSONObject().put("id", session.id).put("index", session.index).put("status", status);
            Location fix = session.fix;
            if (fix != null) data.put("position", new JSONObject().put("timestamp", fix.getTime()).put("coords", new JSONObject()
                .put("latitude", fix.getLatitude()).put("longitude", fix.getLongitude()).put("accuracy", fix.getAccuracy())
                .put("speed", fix.hasSpeed() ? fix.getSpeed() : JSONObject.NULL).put("altitude", JSONObject.NULL)
                .put("altitudeAccuracy", JSONObject.NULL).put("heading", JSONObject.NULL)));
            latest = data;
            sendBroadcast(new Intent(UPDATE).setPackage(getPackageName()), getPackageName() + ".NAVIGATION_INTERNAL");
        } catch (JSONException ignored) { }
    }

    @Override public void onDestroy() {
        if (listening) locations.removeUpdates(this);
        getSystemService(NotificationManager.class).cancel(2);
        if (session != null && latest != null && "running".equals(latest.optString("status"))) publish("stopped");
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
}
