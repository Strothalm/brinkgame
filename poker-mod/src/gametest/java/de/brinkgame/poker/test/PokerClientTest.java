package de.brinkgame.poker.test;

import de.brinkgame.poker.BrinkPoker;
import de.brinkgame.poker.client.PokerScreen;
import net.fabricmc.fabric.api.client.gametest.v1.FabricClientGameTest;
import net.fabricmc.fabric.api.client.gametest.v1.context.ClientGameTestContext;
import net.fabricmc.fabric.api.client.gametest.v1.context.TestSingleplayerContext;
import net.minecraft.core.BlockPos;
import net.minecraft.world.item.Items;

/** Stellt einen Tisch auf, setzt sich mit Bots hin und spielt über die echten Knöpfe. */
public final class PokerClientTest implements FabricClientGameTest {
	private static final int HANDS_TICKS = 1500;

	@Override
	public void runTest(ClientGameTestContext context) {
		context.runOnClient(client -> {
			client.getLanguageManager().setSelected("de_de");
			client.options.languageCode = "de_de";
			client.reloadResourcePacks();
		});
		context.waitTicks(60);
		try (TestSingleplayerContext world = context.worldBuilder().create()) {
			world.getClientWorld().waitForChunksRender();
			BlockPos pos = context.computeOnClient(client -> client.player.blockPosition().offset(0, 0, 2));
			world.getServer().runOnServer(server -> server.overworld().setBlockAndUpdate(pos, BrinkPoker.TABLE.defaultBlockState()));
			context.waitTicks(10);
			context.runOnClient(client -> {
				client.player.setYRot(0);
				client.player.setXRot(25);
			});
			context.waitTicks(5);
			context.takeScreenshot("1-tisch");

			context.getInput().pressKey(options -> options.keyUse);
			context.waitForScreen(PokerScreen.class);
			context.takeScreenshot("2-leer");
			context.clickScreenButton("brinkpoker.button.sit");
			context.waitTicks(5);
			for (int i = 0; i < 7; i++) {
				context.clickScreenButton("brinkpoker.button.add_bot");
				context.waitTicks(3);
			}

			int turns = 0;
			boolean showdown = false;
			for (int tick = 0; tick < HANDS_TICKS && (turns < 6 || !showdown); tick++) {
				context.waitTick();
				boolean canFold = context.computeOnClient(client -> client.screen.children().stream().anyMatch(child ->
						child instanceof net.minecraft.client.gui.components.Button button && button.visible
								&& button.getMessage().getString().equals("Passen")));
				if (canFold) {
					context.takeScreenshot("3-zug-" + turns++);
					if (turns == 1) {
						context.getInput().resizeWindow(640, 480);
						context.waitTicks(3);
						context.takeScreenshot("4-klein");
						context.getInput().resizeWindow(854, 480);
						context.waitTicks(3);
						context.clickScreenButton("brinkpoker.button.raise");
					} else if (!context.tryClickScreenButton("brinkpoker.button.check")) {
						context.runOnClient(client -> client.screen.children().stream()
								.filter(child -> child instanceof net.minecraft.client.gui.components.Button button && button.visible
										&& button.getMessage().getString().startsWith("Mitgehen"))
								.map(child -> (net.minecraft.client.gui.components.Button) child).findFirst().orElseThrow()
								.onPress(new net.minecraft.client.input.KeyEvent(257, 0, 0)));
					}
					context.waitTicks(3);
				}
				boolean won = context.computeOnClient(client -> ((PokerScreen) client.screen).showsResult());
				if (won && !showdown) {
					showdown = true;
					context.waitTicks(2);
					context.takeScreenshot("5-ergebnis");
				}
			}
			if (turns == 0 || !showdown) {
				throw new AssertionError("Keine vollständige Hand gespielt: " + turns + " Züge");
			}
			context.clickScreenButton("brinkpoker.button.stand_up");
			context.waitTicks(10);
			context.takeScreenshot("6-aufgestanden");

			// Abbauen: Tisch fällt als Gegenstand, die Oberfläche schließt sich.
			world.getServer().runOnServer(server -> server.overworld().destroyBlock(pos, true));
			context.waitFor(client -> client.screen == null);
			boolean dropped = world.getServer().computeOnServer(server -> server.overworld().getEntitiesOfClass(
					net.minecraft.world.entity.item.ItemEntity.class, new net.minecraft.world.phys.AABB(pos).inflate(4)).stream()
					.anyMatch(item -> item.getItem().is(BrinkPoker.TABLE_ITEM)));
			boolean recipe = world.getServer().computeOnServer(server -> server.getRecipeManager().byKey(
					net.minecraft.resources.ResourceKey.create(net.minecraft.core.registries.Registries.RECIPE, BrinkPoker.id("poker_table"))).isPresent());
			if (!dropped || !recipe || BrinkPoker.TABLE_ITEM == Items.AIR) {
				throw new AssertionError("Drop: " + dropped + ", Rezept: " + recipe);
			}
		}
	}
}
