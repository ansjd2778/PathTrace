package path.tracing.client;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Client-only railway plan and live MTR progress tracker. */
final class MtrNavigationData {
    private static Plan plan;
    private static int currentLegIndex;
    private static int currentProgressIndex;
    private static int trackedBetweenAfter = -1;
    private static double trackedBetweenProgress = 0.1;
    private static View view = View.idle();
    private static String transferInstruction = "";
    private static int ticks;

    private MtrNavigationData() {}

    static void init() {
        ClientTickEvents.END_CLIENT_TICK.register(client -> {
            if (client.player != null && ++ticks % 5 == 0) update();
        });
    }

    static synchronized boolean activate(JsonObject body) {
        Plan parsed = parse(body);
        if (parsed.legs.isEmpty()) return false;
        plan = parsed;
        currentLegIndex = 0;
        currentProgressIndex = 0;
        trackedBetweenAfter = -1;
        trackedBetweenProgress = 0.1;
        transferInstruction = "";
        update();
        return true;
    }

    static synchronized void clear() {
        plan = null;
        currentLegIndex = 0;
        currentProgressIndex = 0;
        trackedBetweenAfter = -1;
        trackedBetweenProgress = 0.1;
        transferInstruction = "";
        view = View.idle();
    }

    static synchronized boolean isActive() {
        return plan != null && currentLegIndex < plan.legs.size();
    }

    static synchronized View getView() {
        return view;
    }

    private static synchronized void update() {
        if (plan == null || currentLegIndex >= plan.legs.size()) {
            view = View.idle();
            return;
        }
        JsonObject snapshot = MtrDataReader.getSnapshot();
        Map<String, JsonObject> stations = index(snapshot, "stations");
        Map<String, JsonObject> platforms = index(snapshot, "platforms");
        List<JsonObject> trains = array(snapshot, "trains");
        String playerStationId = playerStationId(snapshot);
        JsonObject ridingTrain = trains.stream().filter(train -> bool(train, "playerRiding")).findFirst().orElse(null);

        if (ridingTrain != null) {
            String ridingRoute = trainRouteId(ridingTrain);
            if (!plan.legs.get(currentLegIndex).routeId.equals(ridingRoute)) {
                for (int index = currentLegIndex + 1; index < plan.legs.size(); index++) {
                    if (plan.legs.get(index).routeId.equals(ridingRoute)) {
                        currentLegIndex = index;
                        currentProgressIndex = 0;
                        trackedBetweenAfter = -1;
                        break;
                    }
                }
            }
            if (plan.legs.get(currentLegIndex).routeId.equals(ridingRoute)) transferInstruction = "";
        }

        Leg current = plan.legs.get(currentLegIndex);
        String atStationId = playerStationId;
        String betweenFrom = "";
        String betweenTo = "";
        boolean ridingCurrentRoute = ridingTrain != null && current.routeId.equals(trainRouteId(ridingTrain));
        boolean stoppedAtStation = false;
        if (ridingCurrentRoute) {
            double speed = number(ridingTrain, "speed");
            boolean dwelling = number(ridingTrain, "doorValue") > 0.01
                || number(ridingTrain, "elapsedDwellTicks") > 0;
            stoppedAtStation = Math.abs(speed) < 0.02 && dwelling;
            if (stoppedAtStation && !string(ridingTrain, "stationId").isEmpty()) {
                atStationId = string(ridingTrain, "stationId");
            } else {
                String lastStationId = string(ridingTrain, "lastStationId");
                String thisStationId = string(ridingTrain, "stationId");
                String nextStationId = string(ridingTrain, "nextStationId");
                int thisIndex = findStation(current.stationIds, thisStationId, currentProgressIndex);
                int nextIndex = findStation(current.stationIds, nextStationId, Math.max(0, thisIndex));
                if (thisIndex >= 0 && thisIndex <= currentProgressIndex && nextIndex == thisIndex + 1) {
                    betweenFrom = thisStationId;
                    betweenTo = nextStationId;
                } else {
                    betweenFrom = lastStationId;
                    betweenTo = thisStationId.isEmpty() ? nextStationId : thisStationId;
                }
                atStationId = "";
            }
        }

        if (ridingCurrentRoute && stoppedAtStation && atStationId.equals(current.to)) {
            String previousPlatform = platformLabel(platforms.get(current.alightingPlatformId), current.alightingPlatformId);
            currentLegIndex++;
            currentProgressIndex = 0;
            trackedBetweenAfter = -1;
            if (currentLegIndex >= plan.legs.size()) {
                clear();
                return;
            }
            current = plan.legs.get(currentLegIndex);
            String nextPlatform = platformLabel(platforms.get(current.boardingPlatformId), current.boardingPlatformId);
            transferInstruction = "从 " + previousPlatform + " 到 " + nextPlatform;
        }

        int markerStationIndex = -1;
        int markerBetweenAfter = -1;
        double markerBetweenProgress = 0.1;
        if (!atStationId.isEmpty()) {
            markerStationIndex = findStation(current.stationIds, atStationId, currentProgressIndex);
            if (markerStationIndex >= 0) {
                currentProgressIndex = Math.max(currentProgressIndex, markerStationIndex);
                trackedBetweenAfter = -1;
            }
        } else if (!betweenFrom.isEmpty()) {
            int fromIndex = findStation(current.stationIds, betweenFrom, currentProgressIndex);
            int toIndex = findStation(current.stationIds, betweenTo, Math.max(0, fromIndex));
            if (fromIndex >= 0 && toIndex == fromIndex + 1) {
                markerBetweenAfter = fromIndex;
                currentProgressIndex = Math.max(currentProgressIndex, fromIndex);
            } else if (fromIndex >= 0 && fromIndex + 1 < current.stationIds.size()) {
                markerBetweenAfter = fromIndex;
                currentProgressIndex = Math.max(currentProgressIndex, fromIndex);
            } else if (toIndex > 0) {
                markerBetweenAfter = toIndex - 1;
                currentProgressIndex = Math.max(currentProgressIndex, markerBetweenAfter);
            }
            if (markerBetweenAfter >= 0) {
                double detectedProgress = betweenProgress(snapshot, stations.get(betweenFrom), stations.get(betweenTo));
                if (trackedBetweenAfter != markerBetweenAfter) {
                    trackedBetweenAfter = markerBetweenAfter;
                    trackedBetweenProgress = detectedProgress;
                } else {
                    trackedBetweenProgress = Math.max(trackedBetweenProgress, detectedProgress);
                }
                markerBetweenProgress = trackedBetweenProgress;
            }
        }

        List<ViewLeg> visibleLegs = new ArrayList<>();
        for (int index = currentLegIndex; index < plan.legs.size(); index++) {
            Leg leg = plan.legs.get(index);
            List<String> stationNames = new ArrayList<>();
            for (String stationId : leg.stationIds) stationNames.add(name(stations.get(stationId), stationId));
            String boardingPlatform = platformLabel(platforms.get(leg.boardingPlatformId), leg.boardingPlatformId);
            String alightingPlatform = platformLabel(platforms.get(leg.alightingPlatformId), leg.alightingPlatformId);
            String arrivalStatus = arrivalStatus(leg, platforms.get(leg.boardingPlatformId), trains);
            visibleLegs.add(new ViewLeg(leg.routeName, leg.color, stationNames, boardingPlatform,
                alightingPlatform, arrivalStatus, index == currentLegIndex,
                index == currentLegIndex ? markerStationIndex : -1,
                index == currentLegIndex ? markerBetweenAfter : -1,
                index == currentLegIndex ? markerBetweenProgress : 0.1,
                index == currentLegIndex ? currentProgressIndex : -1));
        }
        ridingCurrentRoute = ridingTrain != null && current.routeId.equals(trainRouteId(ridingTrain));
        String instruction;
        if (ridingCurrentRoute) {
            instruction = "乘坐 " + current.routeName + " 直到 " + name(stations.get(current.to), current.to);
        } else if (playerStationId.equals(current.from)) {
            instruction = transferInstruction.isEmpty()
                ? "请前往 " + platformLabel(platforms.get(current.boardingPlatformId), current.boardingPlatformId) + " 候车"
                : transferInstruction;
        } else {
            instruction = "请返回 " + name(stations.get(current.from), current.from);
        }
        view = new View(true, instruction, Collections.unmodifiableList(visibleLegs));
    }

    private static String arrivalStatus(Leg leg, JsonObject platform, List<JsonObject> trains) {
        for (JsonObject train : trains) {
            if (!leg.routeId.equals(trainRouteId(train)) || !leg.from.equals(string(train, "stationId"))) continue;
            if (Math.abs(number(train, "speed")) >= 0.02
                || (number(train, "doorValue") <= 0.01 && number(train, "elapsedDwellTicks") <= 0)) continue;
            int remaining = Math.max(0, (int) Math.ceil((number(train, "totalDwellTicks")
                - number(train, "elapsedDwellTicks")) / 20.0));
            return remaining > 0 ? "已进站 · 预计还停靠 " + remaining + " 秒" : "已进站";
        }
        long now = System.currentTimeMillis();
        JsonArray arrivals = platform != null && platform.has("upcomingArrivals")
            ? platform.getAsJsonArray("upcomingArrivals") : new JsonArray();
        long best = Long.MAX_VALUE;
        for (JsonElement element : arrivals) {
            if (!element.isJsonObject()) continue;
            JsonObject arrival = element.getAsJsonObject();
            if (!leg.routeId.equals(string(arrival, "routeId"))) continue;
            long arrivalMillis = (long) number(arrival, "arrivalMillis");
            if (arrivalMillis >= now && arrivalMillis < best) best = arrivalMillis;
        }
        if (best == Long.MAX_VALUE) return "暂无实时来车数据";
        long seconds = Math.max(0, (long) Math.ceil((best - now) / 1000.0));
        return seconds < 60 ? "最近一趟车：" + seconds + " 秒后到达"
            : "最近一趟车：" + (seconds / 60) + " 分 " + (seconds % 60) + " 秒后到达";
    }

    private static int findStation(List<String> stationIds, String stationId, int start) {
        for (int index = Math.max(0, start); index < stationIds.size(); index++) {
            if (stationIds.get(index).equals(stationId)) return index;
        }
        for (int index = 0; index < Math.min(start, stationIds.size()); index++) {
            if (stationIds.get(index).equals(stationId)) return index;
        }
        return -1;
    }

    private static double betweenProgress(JsonObject snapshot, JsonObject fromStation, JsonObject toStation) {
        JsonObject player = snapshot.has("playerLocation") && snapshot.get("playerLocation").isJsonObject()
            ? snapshot.getAsJsonObject("playerLocation") : null;
        JsonObject playerPosition = object(player, "position");
        JsonObject fromPosition = object(fromStation, "position");
        JsonObject toPosition = object(toStation, "position");
        if (playerPosition == null || fromPosition == null || toPosition == null) return 0.1;
        double fromDistance = horizontalDistance(playerPosition, fromPosition);
        double toDistance = horizontalDistance(playerPosition, toPosition);
        double total = fromDistance + toDistance;
        if (total < 0.001) return 0.1;
        return Math.max(0.05, Math.min(0.95, fromDistance / total));
    }

    private static double horizontalDistance(JsonObject first, JsonObject second) {
        double dx = number(first, "x") - number(second, "x");
        double dz = number(first, "z") - number(second, "z");
        return Math.sqrt(dx * dx + dz * dz);
    }

    private static JsonObject object(JsonObject value, String property) {
        return value != null && value.has(property) && value.get(property).isJsonObject()
            ? value.getAsJsonObject(property) : null;
    }

    private static Plan parse(JsonObject body) {
        List<Leg> legs = new ArrayList<>();
        JsonArray array = body.has("legs") && body.get("legs").isJsonArray() ? body.getAsJsonArray("legs") : new JsonArray();
        for (JsonElement element : array) {
            if (!element.isJsonObject()) continue;
            JsonObject item = element.getAsJsonObject();
            List<String> stationIds = new ArrayList<>();
            if (item.has("stationIds") && item.get("stationIds").isJsonArray()) {
                for (JsonElement station : item.getAsJsonArray("stationIds")) stationIds.add(station.getAsString());
            }
            if (stationIds.size() < 2) continue;
            legs.add(new Leg(string(item, "routeName"), string(item, "color"), string(item, "routeId"),
                string(item, "boardingPlatformId"), string(item, "alightingPlatformId"),
                stationIds.get(0), stationIds.get(stationIds.size() - 1), stationIds));
        }
        return new Plan(legs);
    }

    private static Map<String, JsonObject> index(JsonObject snapshot, String property) {
        Map<String, JsonObject> result = new HashMap<>();
        for (JsonObject item : array(snapshot, property)) result.put(string(item, "id"), item);
        return result;
    }

    private static List<JsonObject> array(JsonObject value, String property) {
        List<JsonObject> result = new ArrayList<>();
        if (value.has(property) && value.get(property).isJsonArray()) {
            for (JsonElement item : value.getAsJsonArray(property)) if (item.isJsonObject()) result.add(item.getAsJsonObject());
        }
        return result;
    }

    private static String playerStationId(JsonObject snapshot) {
        if (!snapshot.has("playerLocation") || !snapshot.get("playerLocation").isJsonObject()) return "";
        JsonObject location = snapshot.getAsJsonObject("playerLocation");
        return location.has("station") && location.get("station").isJsonObject()
            ? string(location.getAsJsonObject("station"), "id") : "";
    }

    private static String name(JsonObject value, String fallback) {
        String result = string(value, "name");
        return result.isEmpty() ? fallback : result;
    }

    private static String platformLabel(JsonObject value, String fallback) {
        String result = string(value, "name").trim();
        if (!result.isEmpty()) return result.matches(".*(?:站台|Platform).*" ) ? result : result + " 号站台";
        return fallback.isEmpty() ? "站台信息暂缺" : "站台 ID " + fallback;
    }

    private static String string(JsonObject value, String property) {
        return value != null && value.has(property) && !value.get(property).isJsonNull()
            ? value.get(property).getAsString() : "";
    }

    private static double number(JsonObject value, String property) {
        try { return value != null && value.has(property) ? value.get(property).getAsDouble() : 0; }
        catch (Exception ignored) { return 0; }
    }

    private static boolean bool(JsonObject value, String property) {
        return value != null && value.has(property) && value.get(property).getAsBoolean();
    }

    private static String trainRouteId(JsonObject train) {
        String routeId = string(train, "routeId");
        return routeId.isEmpty() ? string(train, "nextRouteId") : routeId;
    }

    private record Plan(List<Leg> legs) {}
    private record Leg(String routeName, String color, String routeId, String boardingPlatformId,
                       String alightingPlatformId, String from, String to, List<String> stationIds) {}

    static final class View {
        final boolean active;
        final String instruction;
        final List<ViewLeg> legs;

        View(boolean active, String instruction, List<ViewLeg> legs) {
            this.active = active;
            this.instruction = instruction;
            this.legs = legs;
        }

        static View idle() { return new View(false, "无目标", List.of()); }
    }

    static final class ViewLeg {
        final String routeName;
        final String color;
        final List<String> stations;
        final String boardingPlatform;
        final String alightingPlatform;
        final String arrivalStatus;
        final boolean current;
        final int markerStationIndex;
        final int markerBetweenAfter;
        final double markerBetweenProgress;
        final int passedThroughIndex;

        ViewLeg(String routeName, String color, List<String> stations, String boardingPlatform,
                String alightingPlatform, String arrivalStatus, boolean current,
                int markerStationIndex, int markerBetweenAfter, double markerBetweenProgress,
                int passedThroughIndex) {
            this.routeName = routeName;
            this.color = color;
            this.stations = stations;
            this.boardingPlatform = boardingPlatform;
            this.alightingPlatform = alightingPlatform;
            this.arrivalStatus = arrivalStatus;
            this.current = current;
            this.markerStationIndex = markerStationIndex;
            this.markerBetweenAfter = markerBetweenAfter;
            this.markerBetweenProgress = markerBetweenProgress;
            this.passedThroughIndex = passedThroughIndex;
        }
    }
}
