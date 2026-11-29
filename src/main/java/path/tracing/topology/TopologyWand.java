package path.tracing.topology;

import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.event.player.AttackBlockCallback;
import net.fabricmc.fabric.api.event.player.UseBlockCallback;
import net.minecraft.client.Minecraft;
import net.minecraft.core.BlockPos;
import net.minecraft.network.chat.TextComponent;
import net.minecraft.world.InteractionHand;
import net.minecraft.world.InteractionResult;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.level.Level;
import path.tracing.ModItems;
import path.tracing.PathTracing;

import java.util.ArrayList;
import java.util.List;

/**
 * 拓扑选区权杖（纯客户端实现，适用于任意服务器）。
 *
 * <p>点方块时立即返回 FAIL：方块不会被破坏、也不会触发方块交互；
 * 选点状态保存在客户端（{@link TopologyClientData}），提示直接打到本地聊天栏。
 * 因为不向服务端发送任何数据，所以在别人的服务器上同样可用。</p>
 *
 * <p>规则：左/右键记录两个角点 → 再敲任意方块创建选区；
 * Shift+点击 = 未完成时撤回上一个角点 / 已完成时删除选区；
 * 开始选新选区时自动顶掉旧选区。</p>
 */
public final class TopologyWand {

    private static final List<BlockPos> PENDING = new ArrayList<>();

    /** 同一次点击可能触发两遍回调（客户端预测 + 实际处理），用「位置 + 时间」去重。 */
    private static BlockPos lastPos = null;
    private static long lastMs = 0L;
    private static final long DEBOUNCE_MS = 250L;
    private static boolean inited = false;

    private TopologyWand() {}

    public static void init() {
        AttackBlockCallback.EVENT.register((player, world, hand, pos, direction) ->
            handle(player, world, pos));
        UseBlockCallback.EVENT.register((player, world, hand, hit) ->
            handle(player, world, hit.getBlockPos()));
        // 客户端 tick 推进扫描（远程服务器也能扫，因为只读客户端已加载区块）
        ClientTickEvents.END_CLIENT_TICK.register(client -> TopologyScanManager.tick());
        PathTracing.LOGGER.info("[Wand] 客户端选区权杖已就绪（无需服务端）");
    }

    private static InteractionResult handle(Player player, Level world, BlockPos pos) {
        if (!world.isClientSide) return InteractionResult.PASS;
        boolean holding = player.getItemInHand(InteractionHand.MAIN_HAND).is(ModItems.TOPOLOGY_WAND)
            || player.getItemInHand(InteractionHand.OFF_HAND).is(ModItems.TOPOLOGY_WAND);
        if (!holding) return InteractionResult.PASS;

        // 去重：同一个方块在 250ms 内的重复回调视为同一次点击
        long now = System.currentTimeMillis();
        if (lastPos != null && lastPos.equals(pos) && now - lastMs < DEBOUNCE_MS) {
            return InteractionResult.FAIL;
        }
        lastPos = pos.immutable();
        lastMs = now;

        if (player.isShiftKeyDown()) {
            if (!PENDING.isEmpty()) {
                BlockPos removed = PENDING.remove(PENDING.size() - 1);
                chat("§e已撤回角点 " + fmt(removed) + "（剩余 " + PENDING.size() + "/2）");
            } else if (TopologyClientData.hasSelection()) {
                TopologyClientData.clearSelection();
                chat("§c已删除拓扑选区");
            } else {
                chat("§7没有待撤回的角点，也没有选区");
            }
            return InteractionResult.FAIL;
        }

        if (PENDING.size() >= 2) {
            BlockPos a = PENDING.get(0);
            BlockPos b = PENDING.get(1);
            TopologyClientData.setSelection(a.getX(), a.getY(), a.getZ(), b.getX(), b.getY(), b.getZ());
            PENDING.clear();
            chat("§a拓扑选区已创建：" + fmt(a) + " → " + fmt(b)
                + "（§7" + (Math.abs(b.getX() - a.getX()) + 1) + "×"
                + (Math.abs(b.getY() - a.getY()) + 1) + "×"
                + (Math.abs(b.getZ() - a.getZ()) + 1) + "§a）");
            return InteractionResult.FAIL;
        }

        if (PENDING.isEmpty() && TopologyClientData.hasSelection()) {
            TopologyClientData.clearSelection();
            chat("§7已清除上一个拓扑选区");
        }
        PENDING.add(pos.immutable());
        String tip = PENDING.size() == 1 ? "再敲一次选第二个角点" : "再敲任意方块创建选区";
        chat("§b已选角点 " + PENDING.size() + "/2：" + fmt(pos) + "（§7" + tip + "§b）");
        return InteractionResult.FAIL;
    }

    public static void chat(String text) {
        Minecraft mc = Minecraft.getInstance();
        if (mc.player != null) mc.player.displayClientMessage(new TextComponent(text), false);
        PathTracing.LOGGER.info("[Wand] {}", text);
    }

    private static String fmt(BlockPos p) {
        return p.getX() + "," + p.getY() + "," + p.getZ();
    }
}