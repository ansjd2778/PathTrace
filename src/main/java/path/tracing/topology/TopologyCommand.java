package path.tracing.topology;

import com.mojang.brigadier.arguments.IntegerArgumentType;
import com.mojang.brigadier.arguments.StringArgumentType;
import net.fabricmc.fabric.api.command.v1.CommandRegistrationCallback;
import net.fabricmc.fabric.api.event.lifecycle.v1.ServerLifecycleEvents;
import net.fabricmc.fabric.api.event.lifecycle.v1.ServerTickEvents;
import net.fabricmc.fabric.api.event.player.AttackBlockCallback;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.commands.Commands;
import net.minecraft.core.BlockPos;
import net.minecraft.network.chat.TextComponent;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.InteractionResult;
import path.tracing.PathTracing;

import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 拓扑功能的游戏内入口：
 * <ul>
 *   <li><b>选区模式</b>：{@code /toposelect} 进入（再次输入取消）。模式内连续两次<b>左键点方块</b>
 *       记录第一角与第二角；两次左键都被<b>取消</b>，所以方块不会被破坏、也没有掉落物与音效
 *       （这就是"创世神小木斧"那种手感 ✓）。选满两角自动退出模式，并写入持久化（新选区覆盖旧选区）。</li>
 *   <li><b>提交扫描</b>：{@code /toposcan <x1> <y1> <z1> <x2> <y2> <z2> [blockId]}；
 *       省略坐标时使用最新选区，省略 blockId 时使用已保存的识别方块。</li>
 *   <li><b>Tick</b>：{@code ServerTickEvents.END_SERVER_TICK} 推进分批扫描。</li>
 * </ul>
 */
public final class TopologyCommand {

    /** 处于选区模式的玩家 → 已记录的第一角（null 表示还没记录）。 */
    private static final Map<UUID, BlockPos> SELECT_MODE = new ConcurrentHashMap<>();

    private TopologyCommand() {
    }

    /** 在模组初始化时调用（服务端与客户端都会执行，实际逻辑只在服务端生效）。 */
    public static void init() {
        // ---- 左键选区（两次）----
        AttackBlockCallback.EVENT.register((player, world, hand, pos, direction) -> {
            // 只在服务端处理：客户端照常发包，服务端取消 → 方块不会被破坏
            if (world.isClientSide()) return InteractionResult.PASS;
            if (!(player instanceof ServerPlayer serverPlayer)) return InteractionResult.PASS;
            UUID id = serverPlayer.getUUID();
            if (!SELECT_MODE.containsKey(id)) return InteractionResult.PASS;

            BlockPos first = SELECT_MODE.get(id);
            if (first == null) {
                SELECT_MODE.put(id, pos.immutable());
                serverPlayer.sendMessage(
                    new TextComponent("§b[拓扑] 第一角 (" + pos.getX() + ", " + pos.getY() + ", " + pos.getZ()
                        + ")，请左键点击第二角"), id);
            } else {
                SELECT_MODE.remove(id);
                ServerLevel level = serverPlayer.getLevel();
                TopologySavedData.get(level).setSelection(
                    first.getX(), first.getY(), first.getZ(), pos.getX(), pos.getY(), pos.getZ());
                long volume = TopologyResult.volume(first.getX(), first.getY(), first.getZ(),
                    pos.getX(), pos.getY(), pos.getZ());
                serverPlayer.sendMessage(new TextComponent(
                    "§a[拓扑] 选区已保存：(" + first.getX() + ", " + first.getY() + ", " + first.getZ()
                        + ") → (" + pos.getX() + ", " + pos.getY() + ", " + pos.getZ() + ")  体积 " + volume
                        + (volume > TopologyScanManager.MAX_VOLUME
                            ? "  §c（超过上限 " + TopologyScanManager.MAX_VOLUME + "，扫描会被拒绝）" : "")), id);
            }
            // 取消这次攻击：不破坏方块、不产生掉落物
            return InteractionResult.FAIL;
        });

        // ---- 命令 ----
        CommandRegistrationCallback.EVENT.register((dispatcher, dedicated) -> {
            dispatcher.register(Commands.literal("toposelect").executes(ctx -> {
                ServerPlayer player = ctx.getSource().getPlayerOrException();
                UUID id = player.getUUID();
                if (SELECT_MODE.remove(id) != null) {
                    player.sendMessage(new TextComponent("§e[拓扑] 已退出选区模式"), id);
                    return 1;
                }
                SELECT_MODE.put(id, null);
                player.sendMessage(new TextComponent("§b[拓扑] 选区模式已开启：连续两次左键点方块确定两个角（不会破坏方块）"), id);
                return 1;
            }));

            // 用扁平结构逐层 then，避免深层嵌套括号出错
            var blockIdArg = Commands.argument("blockId", StringArgumentType.string())
                .executes(ctx -> submitExplicit(ctx.getSource(),
                    IntegerArgumentType.getInteger(ctx, "x1"),
                    IntegerArgumentType.getInteger(ctx, "y1"),
                    IntegerArgumentType.getInteger(ctx, "z1"),
                    IntegerArgumentType.getInteger(ctx, "x2"),
                    IntegerArgumentType.getInteger(ctx, "y2"),
                    IntegerArgumentType.getInteger(ctx, "z2"),
                    StringArgumentType.getString(ctx, "blockId")));
            var z2Arg = Commands.argument("z2", IntegerArgumentType.integer())
                .executes(ctx -> submitExplicit(ctx.getSource(),
                    IntegerArgumentType.getInteger(ctx, "x1"),
                    IntegerArgumentType.getInteger(ctx, "y1"),
                    IntegerArgumentType.getInteger(ctx, "z1"),
                    IntegerArgumentType.getInteger(ctx, "x2"),
                    IntegerArgumentType.getInteger(ctx, "y2"),
                    IntegerArgumentType.getInteger(ctx, "z2"),
                    null))
                .then(blockIdArg);
            var y2Arg = Commands.argument("y2", IntegerArgumentType.integer()).then(z2Arg);
            var x2Arg = Commands.argument("x2", IntegerArgumentType.integer()).then(y2Arg);
            var z1Arg = Commands.argument("z1", IntegerArgumentType.integer()).then(x2Arg);
            var y1Arg = Commands.argument("y1", IntegerArgumentType.integer()).then(z1Arg);
            var x1Arg = Commands.argument("x1", IntegerArgumentType.integer()).then(y1Arg);
            dispatcher.register(Commands.literal("toposcan")
                .executes(ctx -> submitWithSelection(ctx.getSource(), null))
                .then(x1Arg));
        });

        // ---- 每 tick 推进分批扫描 ----
        ServerTickEvents.END_SERVER_TICK.register(server -> {
            try {
                TopologyScanManager.tick();
            } catch (Throwable t) {
                PathTracing.LOGGER.warn("[Topology] tick 推进失败", t);
            }
        });

        // ---- 关闭时清理运行中任务与选区模式标志（static 字段跨世界会残留，必须清）----
        ServerLifecycleEvents.SERVER_STOPPING.register(server -> {
            TopologyScanManager.shutdown();
            TopologyScanManager.RESULTS.clear();
            SELECT_MODE.clear();
        });
    }

    private static int submitWithSelection(CommandSourceStack source, String blockId) {
        ServerLevel level = source.getLevel();
        int[] sel = TopologySavedData.get(level).selection();
        if (sel.length != 6) {
            source.sendFailure(new TextComponent("没有可用选区：请先 /toposelect 然后左键点两个方块"));
            return 0;
        }
        return submit(source, sel[0], sel[1], sel[2], sel[3], sel[4], sel[5], blockId);
    }

    private static int submitExplicit(CommandSourceStack source,
                                      int x1, int y1, int z1, int x2, int y2, int z2, String blockId) {
        return submit(source, x1, y1, z1, x2, y2, z2, blockId);
    }

    private static int submit(CommandSourceStack source,
                              int x1, int y1, int z1, int x2, int y2, int z2, String blockId) {
        // 一旦提交扫描就退出选区模式，避免"选区模式"标志位残留导致之后的左键被误拦截
        ServerPlayer submitter = source.getEntity() instanceof ServerPlayer sp ? sp : null;
        if (submitter != null) {
            SELECT_MODE.remove(submitter.getUUID());
        }
        ServerLevel level = source.getLevel();
        String scanId = TopologyScanManager.submit(level, x1, y1, z1, x2, y2, z2, blockId);
        TopologyResult result = TopologyScanManager.get(scanId);
        if (result != null && "failed".equals(result.status)) {
            source.sendFailure(new TextComponent("扫描未开始：" + result.message));
            return 0;
        }
        source.sendSuccess(new TextComponent("§a[拓扑] 已提交扫描 " + scanId
            + "（方块 " + (result == null ? "?" : result.blockId) + "），完成后可访问 /api/topology?scanId=" + scanId), false);
        return 1;
    }
}
