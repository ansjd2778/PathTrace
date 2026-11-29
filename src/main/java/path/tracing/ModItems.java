package path.tracing;

import net.fabricmc.fabric.api.item.v1.FabricItemSettings;
import net.minecraft.core.Registry;
import net.minecraft.world.item.CreativeModeTab;
import net.minecraft.world.item.Item;

public class ModItems {

    public static final Item SCANNER = new Item(new FabricItemSettings()
        .tab(CreativeModeTab.TAB_TOOLS)
        .stacksTo(1));

    public static final Item PATH_POINT_PEN = new Item(new FabricItemSettings()
        .tab(CreativeModeTab.TAB_TOOLS)
        .stacksTo(1));

    /** 拓扑选区魔杖（类似创世神小斧头，无需切换模式）。 */
    public static final Item TOPOLOGY_WAND = new Item(new FabricItemSettings()
        .tab(CreativeModeTab.TAB_TOOLS)
        .stacksTo(1));

    public static void init() {
        Registry.register(Registry.ITEM, PathTracing.id("scanner"), SCANNER);
        Registry.register(Registry.ITEM, PathTracing.id("path_point_pen"), PATH_POINT_PEN);
        Registry.register(Registry.ITEM, PathTracing.id("topology_wand"), TOPOLOGY_WAND);
    }
}
