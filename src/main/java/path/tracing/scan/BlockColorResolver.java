package path.tracing.scan;

import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;

public class BlockColorResolver {

    public static final int COLOR_WHITE = 0xFFFFFFFF;
    public static final int COLOR_ORANGE = 0xFFFFA500;
    public static final int COLOR_MAGENTA = 0xFFFF00FF;
    public static final int COLOR_LIGHT_BLUE = 0xFFADD8E6;
    public static final int COLOR_YELLOW = 0xFFFFFF00;
    public static final int COLOR_LIME = 0xFF32CD32;
    public static final int COLOR_PINK = 0xFFFFC0CB;
    public static final int COLOR_GRAY = 0xFF808080;
    public static final int COLOR_LIGHT_GRAY = 0xFFD3D3D3;
    public static final int COLOR_CYAN = 0xFF00FFFF;
    public static final int COLOR_PURPLE = 0xFF800080;
    public static final int COLOR_BLUE = 0xFF0000FF;
    public static final int COLOR_BROWN = 0xFFA52A2A;
    public static final int COLOR_GREEN = 0xFF008000;
    public static final int COLOR_RED = 0xFFFF0000;
    public static final int COLOR_BLACK = 0xFF000000;

    public static int getColor(BlockState state) {
        if (state == null || state.isAir()) {
            return 0;
        }
        Block block = state.getBlock();
        if (block == Blocks.WHITE_CONCRETE) return COLOR_WHITE;
        if (block == Blocks.ORANGE_CONCRETE) return COLOR_ORANGE;
        if (block == Blocks.MAGENTA_CONCRETE) return COLOR_MAGENTA;
        if (block == Blocks.LIGHT_BLUE_CONCRETE) return COLOR_LIGHT_BLUE;
        if (block == Blocks.YELLOW_CONCRETE) return COLOR_YELLOW;
        if (block == Blocks.LIME_CONCRETE) return COLOR_LIME;
        if (block == Blocks.PINK_CONCRETE) return COLOR_PINK;
        if (block == Blocks.GRAY_CONCRETE) return COLOR_GRAY;
        if (block == Blocks.LIGHT_GRAY_CONCRETE) return COLOR_LIGHT_GRAY;
        if (block == Blocks.CYAN_CONCRETE) return COLOR_CYAN;
        if (block == Blocks.PURPLE_CONCRETE) return COLOR_PURPLE;
        if (block == Blocks.BLUE_CONCRETE) return COLOR_BLUE;
        if (block == Blocks.BROWN_CONCRETE) return COLOR_BROWN;
        if (block == Blocks.GREEN_CONCRETE) return COLOR_GREEN;
        if (block == Blocks.RED_CONCRETE) return COLOR_RED;
        if (block == Blocks.BLACK_CONCRETE) return COLOR_BLACK;
        return 0;
    }

    public static boolean isTargetBlock(BlockState state) {
        if (state == null || state.isAir()) {
            return false;
        }
        Block block = state.getBlock();
        return block == Blocks.WHITE_CONCRETE
            || block == Blocks.ORANGE_CONCRETE
            || block == Blocks.MAGENTA_CONCRETE
            || block == Blocks.LIGHT_BLUE_CONCRETE
            || block == Blocks.YELLOW_CONCRETE
            || block == Blocks.LIME_CONCRETE
            || block == Blocks.PINK_CONCRETE
            || block == Blocks.GRAY_CONCRETE
            || block == Blocks.LIGHT_GRAY_CONCRETE
            || block == Blocks.CYAN_CONCRETE
            || block == Blocks.PURPLE_CONCRETE
            || block == Blocks.BLUE_CONCRETE
            || block == Blocks.BROWN_CONCRETE
            || block == Blocks.GREEN_CONCRETE
            || block == Blocks.RED_CONCRETE
            || block == Blocks.BLACK_CONCRETE;
    }
}
