package org.transitcompass.app;

import android.location.Location;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class NavigationSession {
    private static final long MAX_FIX_AGE_MS = 30_000;
    final String id;
    final boolean english;
    private final JSONArray steps;
    int index;
    Location fix;
    private Location last;
    private long eligibleSince = -1;
    private boolean boardingStopSeen;
    boolean nearStop;

    NavigationSession(JSONObject request) throws JSONException {
        id = request.getString("id");
        english = request.optBoolean("english");
        steps = request.getJSONArray("steps");
        index = request.getInt("index");
        if (id.isEmpty() || steps.length() < 2 || steps.length() > 1025 || index < 0 || index >= steps.length() - 1) {
            throw new JSONException("Invalid navigation session");
        }
    }

    JSONObject step() { return steps.optJSONObject(index); }
    String kind() { return step().optString("kind"); }
    String instruction() { return step().optString("title", "Transit Compass"); }
    boolean arrived() { return index == steps.length() - 1; }

    boolean moveTo(int next, int expected) {
        if (expected != index || next < 0 || next >= steps.length() || Math.abs(next - index) != 1) return false;
        index = next;
        resetEvidence();
        return true;
    }

    private void resetEvidence() {
        last = null;
        eligibleSince = -1;
        boardingStopSeen = false;
        nearStop = false;
    }

    private static float distance(double lat, double lon, JSONObject point) {
        if (point == null) return Float.POSITIVE_INFINITY;
        double endLat = point.optDouble("lat"), endLon = point.optDouble("lng");
        if (!Double.isFinite(endLat) || !Double.isFinite(endLon) || Math.abs(endLat) > 90 || Math.abs(endLon) > 180) {
            return Float.POSITIVE_INFINITY;
        }
        float[] result = new float[1];
        Location.distanceBetween(lat, lon, endLat, endLon, result);
        return result[0];
    }

    /** Uses the same freshness, proximity and sustained-motion thresholds as the web GO session. */
    boolean accept(Location location, long now) {
        long time = location.getTime();
        if (fix != null && time <= fix.getTime()) return false;
        if (now - time > MAX_FIX_AGE_MS || time - now > 5000 || arrived()) return false;
        fix = location;
        if (!location.hasAccuracy() || !Float.isFinite(location.getAccuracy()) || location.getAccuracy() < 0 || location.getAccuracy() > 60) {
            resetEvidence();
            return false;
        }
        if (last != null && time - last.getTime() > MAX_FIX_AGE_MS) resetEvidence();
        double lat = location.getLatitude(), lon = location.getLongitude();
        if (!Double.isFinite(lat) || !Double.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return false;
        float gap = distance(lat, lon, step().optJSONObject("target"));
        float speed = location.hasSpeed() && Float.isFinite(location.getSpeed()) && location.getSpeed() >= 0 ? location.getSpeed()
            : last == null ? Float.NaN : last.distanceTo(location) * 1000 / (time - last.getTime());
        last = location;
        nearStop = kind().equals("ride") && gap <= 250;
        boolean eligible = gap <= (kind().equals("walk") ? 40 : 70);
        long duration = 2000;
        if (kind().equals("board")) {
            boardingStopSeen |= gap <= 60;
            JSONObject destination = step().optJSONObject("rideDestination"), origin = step().optJSONObject("target");
            float destinationGap = distance(lat, lon, destination);
            eligible = boardingStopSeen && gap >= 100 && speed >= 2.5 && speed <= 55 && destination != null && origin != null
                && Float.isFinite(destinationGap) && destinationGap + 50 < distance(origin.optDouble("lat"), origin.optDouble("lng"), destination);
            duration = 8000;
        } else if (kind().equals("alight")) {
            eligible &= speed <= 2;
            duration = 8000;
        }
        if (!eligible) eligibleSince = -1;
        else if (eligibleSince < 0) eligibleSince = time;
        return eligibleSince >= 0 && time - eligibleSince >= duration && moveTo(index + 1, index);
    }
}
