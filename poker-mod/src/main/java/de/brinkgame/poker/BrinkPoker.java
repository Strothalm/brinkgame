package de.brinkgame.poker;

import net.fabricmc.api.ModInitializer;
import net.fabricmc.fabric.api.itemgroup.v1.ItemGroupEvents;
import net.fabricmc.fabric.api.networking.v1.PayloadTypeRegistry;
import net.fabricmc.fabric.api.networking.v1.ServerPlayNetworking;
import net.fabricmc.fabric.api.object.builder.v1.block.entity.FabricBlockEntityTypeBuilder;
import net.minecraft.core.Registry;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.core.registries.Registries;
import net.minecraft.resources.ResourceKey;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.item.BlockItem;
import net.minecraft.world.item.CreativeModeTabs;
import net.minecraft.world.item.Item;
import net.minecraft.world.level.block.SoundType;
import net.minecraft.world.level.block.entity.BlockEntityType;
import net.minecraft.world.level.block.state.BlockBehaviour;
import net.minecraft.world.level.material.MapColor;

public final class BrinkPoker implements ModInitializer {
	public static final String MOD_ID = "brinkpoker";

	private static final ResourceLocation TABLE_ID = id("poker_table");

	public static final PokerTableBlock TABLE = Registry.register(BuiltInRegistries.BLOCK, TABLE_ID, new PokerTableBlock(
			BlockBehaviour.Properties.of()
					.setId(ResourceKey.create(Registries.BLOCK, TABLE_ID))
					.mapColor(MapColor.COLOR_GREEN)
					.strength(2.5F)
					.sound(SoundType.WOOD)
					.noOcclusion()));

	public static final Item TABLE_ITEM = Registry.register(BuiltInRegistries.ITEM, TABLE_ID, new BlockItem(TABLE,
			new Item.Properties().setId(ResourceKey.create(Registries.ITEM, TABLE_ID)).useBlockDescriptionPrefix()));

	public static final BlockEntityType<PokerTableBlockEntity> TABLE_ENTITY = Registry.register(
			BuiltInRegistries.BLOCK_ENTITY_TYPE, TABLE_ID,
			FabricBlockEntityTypeBuilder.create(PokerTableBlockEntity::new, TABLE).build());

	public static ResourceLocation id(String path) {
		return ResourceLocation.fromNamespaceAndPath(MOD_ID, path);
	}

	@Override
	public void onInitialize() {
		ItemGroupEvents.modifyEntriesEvent(CreativeModeTabs.FUNCTIONAL_BLOCKS).register(entries -> entries.accept(TABLE_ITEM));
		PayloadTypeRegistry.playS2C().register(TableStatePayload.TYPE, TableStatePayload.CODEC);
		PayloadTypeRegistry.playC2S().register(TableActionPayload.TYPE, TableActionPayload.CODEC);
		ServerPlayNetworking.registerGlobalReceiver(TableActionPayload.TYPE, (payload, context) ->
				PokerTableBlockEntity.handle(context.player(), payload));
	}
}
