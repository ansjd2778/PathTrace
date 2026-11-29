package path.tracing.topology;

import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.ListTag;
import net.minecraft.nbt.Tag;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.level.saveddata.SavedData;

import java.util.ArrayList;
import java.util.List;

/**
 * 拓扑功能的持久化数据（1.18.2 里对应 {@link SavedData}，1.19.4+ 才改名 PersistentState）。
 *
 * <p>保存三样东西：</p>
 * <ol>
 *   <li><b>最新选区</b>：两个角坐标 + 是否有效（新选区写入时整体覆盖旧选区）；</li>
 *   <li><b>识别方块 id</b>：网页弹窗里改的那个值，默认 {@code mishanguc:road}；</li>
 *   <li><b>标记点列表</b>：id / 坐标 / label / color。</li>
 * </ol>
 *
 * <p>线程安全：写操作全部 synchronized，并且只允许在服务端主线程写。
 * 只有 {@link #snapshotJson()} 之类的只读快照会被 HTTP 线程调用。</p>
 */
public final class TopologySavedData extends SavedData {

    public static final String DATA_NAME = "path_tracing_topology";
    /** 默认识别方块：迷上城建的道路方块（内部名 road）。 */
    public static final String DEFAULT_BLOCK_ID = "mishanguc:road*";

    /** 标记点。 */
    public static final class Marker {
        public final String id;
        public final int x, y, z;
        public final String label;
        public final String color;

        Marker(String id, int x, int y, int z, String label, String color) {
            this.id = id;
            this.x = x;
            this.y = y;
            this.z = z;
            this.label = label == null ? "" : label;
            this.color = color == null ? "" : color;
        }
    }

    private boolean hasSelection;
    private int sx1, sy1, sz1, sx2, sy2, sz2;
    private String blockId = DEFAULT_BLOCK_ID;
    private int nextMarkerSeq = 1;
    private final List<Marker> markers = new ArrayList<>();

    public TopologySavedData() {
    }

    /** 从 NBT 还原。 */
    public static TopologySavedData fromTag(CompoundTag tag) {
        TopologySavedData d = new TopologySavedData();
        d.hasSelection = tag.getBoolean("HasSelection");
        d.sx1 = tag.getInt("SX1");
        d.sy1 = tag.getInt("SY1");
        d.sz1 = tag.getInt("SZ1");
        d.sx2 = tag.getInt("SX2");
        d.sy2 = tag.getInt("SY2");
        d.sz2 = tag.getInt("SZ2");
        if (tag.contains("BlockId")) {
            String v = tag.getString("BlockId");
            if (!v.isEmpty()) d.blockId = v;
        }
        d.nextMarkerSeq = Math.max(1, tag.getInt("NextMarkerSeq"));
        if (tag.contains("Markers", Tag.TAG_LIST)) {
            ListTag list = tag.getList("Markers", Tag.TAG_COMPOUND);
            for (int i = 0; i < list.size(); i++) {
                CompoundTag m = list.getCompound(i);
                d.markers.add(new Marker(
                    m.getString("Id"), m.getInt("X"), m.getInt("Y"), m.getInt("Z"),
                    m.getString("Label"), m.getString("Color")));
            }
        }
        return d;
    }

    @Override
    public CompoundTag save(CompoundTag tag) {
        tag.putBoolean("HasSelection", hasSelection);
        tag.putInt("SX1", sx1);
        tag.putInt("SY1", sy1);
        tag.putInt("SZ1", sz1);
        tag.putInt("SX2", sx2);
        tag.putInt("SY2", sy2);
        tag.putInt("SZ2", sz2);
        tag.putString("BlockId", blockId);
        tag.putInt("NextMarkerSeq", nextMarkerSeq);
        ListTag list = new ListTag();
        for (Marker m : markers) {
            CompoundTag c = new CompoundTag();
            c.putString("Id", m.id);
            c.putInt("X", m.x);
            c.putInt("Y", m.y);
            c.putInt("Z", m.z);
            c.putString("Label", m.label);
            c.putString("Color", m.color);
            list.add(c);
        }
        tag.put("Markers", list);
        return tag;
    }

    /** 取该世界的数据（首次会创建）。必须在服务端主线程调用。 */
    public static TopologySavedData get(ServerLevel level) {
        return level.getDataStorage().computeIfAbsent(
            TopologySavedData::fromTag, TopologySavedData::new, DATA_NAME);
    }

    // ---------------- 选区 ----------------

    /** 写入最新选区（新选区自动覆盖旧选区）。 */
    public synchronized void setSelection(int x1, int y1, int z1, int x2, int y2, int z2) {
        this.hasSelection = true;
        this.sx1 = x1; this.sy1 = y1; this.sz1 = z1;
        this.sx2 = x2; this.sy2 = y2; this.sz2 = z2;
        setDirty();
    }

    /** 清空选区（魔杖 Shift+点击删除选区时调用）。 */
    public synchronized void clearSelection() {
        this.hasSelection = false;
        setDirty();
    }

    public synchronized boolean hasSelection() {
        return hasSelection;
    }

    public synchronized int[] selection() {
        return hasSelection
            ? new int[]{sx1, sy1, sz1, sx2, sy2, sz2}
            : new int[0];
    }

    // ---------------- 识别方块 ----------------

    public synchronized String blockId() {
        return blockId;
    }

    public synchronized void setBlockId(String value) {
        if (value == null || value.trim().isEmpty()) return;
        this.blockId = value.trim();
        setDirty();
    }

    // ---------------- 标记点 ----------------

    public synchronized Marker addMarker(int x, int y, int z, String label, String color) {
        Marker m = new Marker("m" + (nextMarkerSeq++), x, y, z, label, color);
        markers.add(m);
        setDirty();
        return m;
    }

    public synchronized List<Marker> markers() {
        return new ArrayList<>(markers);
    }

    public synchronized boolean removeMarker(String id) {
        boolean removed = markers.removeIf(m -> m.id.equals(id));
        if (removed) setDirty();
        return removed;
    }
}
