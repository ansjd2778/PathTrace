package path.tracing;

import net.fabricmc.api.ModInitializer;

import net.minecraft.resources.ResourceLocation;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import path.tracing.scan.PathTracingScan;

public class PathTracing implements ModInitializer {
	public static final String MOD_ID = "path-tracing";

	public static final Logger LOGGER = LoggerFactory.getLogger(MOD_ID);

	@Override
	public void onInitialize() {
		LOGGER.info("[PathTracing] 模组初始化开始");
		ModItems.init();
		PathTracingScan.init();
		path.tracing.topology.TopologyCommand.init();
		path.tracing.topology.TopologyWand.init();
		LOGGER.info("[PathTracing] 模组初始化完成");
	}

	public static ResourceLocation id(String path) {
		return new ResourceLocation(MOD_ID, path);
	}
}
