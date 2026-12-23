package de.brinkgame.poker.test;

import de.brinkgame.poker.BrinkPoker;
import de.brinkgame.poker.PokerTableBlockEntity;
import de.brinkgame.poker.client.PokerScreen;
import java.util.Set;
import net.fabricmc.fabric.api.client.gametest.v1.FabricClientGameTest;
import net.fabricmc.fabric.api.client.gametest.v1.context.ClientGameTestContext;
import net.fabricmc.fabric.api.client.gametest.v1.context.TestSingleplayerContext;
import net.minecraft.core.BlockPos;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.entity.item.ItemEntity;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.Vec3;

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
			// Wie ein Spieler aufstellen: Gegenstand in die Hand, auf den Boden schauen, Rechtsklick.
			world.getServer().runOnServer(server -> {
				server.overworld().setDayTime(6000);
				server.getPlayerList().getPlayers().getFirst().getInventory().setItem(0, new ItemStack(BrinkPoker.TABLE_ITEM));
			});
			context.waitTicks(15);
			look(context, 0, 40);
			context.takeScreenshot("0-hand");
			context.getInput().pressKey(options -> options.keyUse);
			context.waitTicks(10);
			look(context, 0, 25);
			context.takeScreenshot("1-tisch");
			BlockPos main = world.getServer().computeOnServer(server -> BlockPos.betweenClosedStream(new AABB(pos).inflate(3))
					.filter(p -> server.overworld().getBlockEntity(p) instanceof PokerTableBlockEntity).findFirst().orElseThrow().immutable());
			long parts = world.getServer().computeOnServer(server -> BlockPos.betweenClosedStream(new AABB(main).inflate(4))
					.filter(p -> server.overworld().getBlockState(p).is(BrinkPoker.TABLE)).count());
			if (parts != 6) {
				throw new AssertionError("Tisch hat " + parts + " Teile");
			}
			view(context, world, main, 3.2, 2.2, 0.5, "1b-schraeg");
			view(context, world, main, 0.5, 3.4, -1.2, "1c-oben");
			view(context, world, main, -3, 0.2, -2.4, "1d-tief");
			view(context, world, main, 0.5, 0, -1.6, "1e-zurueck");
			look(context, 0, 25);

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

			// Ein Eckteil abbauen: Der ganze Tisch verschwindet, genau ein Gegenstand fällt, die Oberfläche schließt sich.
			world.getServer().runOnServer(server -> server.overworld().destroyBlock(main.offset(1, 0, 1), true));
			context.waitFor(client -> client.screen == null);
			boolean dropped = world.getServer().computeOnServer(server -> {
				AABB area = new AABB(main).inflate(5);
				int items = server.overworld().getEntitiesOfClass(ItemEntity.class, area).stream()
						.filter(item -> item.getItem().is(BrinkPoker.TABLE_ITEM)).mapToInt(item -> item.getItem().getCount()).sum();
				int held = server.getPlayerList().getPlayers().getFirst().getInventory().countItem(BrinkPoker.TABLE_ITEM);
				boolean gone = BlockPos.betweenClosedStream(area).noneMatch(p -> server.overworld().getBlockState(p).is(BrinkPoker.TABLE));
				return gone && items + held == 1;
			});
			boolean recipe = world.getServer().computeOnServer(server -> server.getRecipeManager().byKey(
					net.minecraft.resources.ResourceKey.create(net.minecraft.core.registries.Registries.RECIPE, BrinkPoker.id("poker_table"))).isPresent());
			if (!dropped || !recipe) {
				throw new AssertionError("Drop: " + dropped + ", Rezept: " + recipe);
			}
		}
	}

	private static void look(ClientGameTestContext context, float yaw, float pitch) {
		context.runOnClient(client -> {
			client.player.setYRot(yaw);
			client.player.setXRot(pitch);
		});
		context.waitTicks(5);
	}

	/** Stellt den Spieler relativ zum Tisch auf, richtet den Blick auf die Tischmitte und macht ein Bild. */
	private static void view(ClientGameTestContext context, TestSingleplayerContext world, BlockPos main,
			double dx, double dy, double dz, String name) {
		Vec3 feet = new Vec3(main.getX() + dx, main.getY() + dy, main.getZ() + dz);
		Vec3 aim = new Vec3(main.getX() + 0.5, main.getY() + 0.7, main.getZ() + 1).subtract(feet.add(0, 1.62, 0));
		float yaw = (float) Math.toDegrees(Math.atan2(-aim.x, aim.z));
		float pitch = (float) Math.toDegrees(-Math.atan2(aim.y, Math.hypot(aim.x, aim.z)));
		world.getServer().runOnServer(server -> {
			ServerPlayer player = server.getPlayerList().getPlayers().getFirst();
			player.setNoGravity(dy > 0);
			player.teleportTo(server.overworld(), feet.x, feet.y, feet.z, Set.of(), yaw, pitch, true);
		});
		context.runOnClient(client -> client.player.setNoGravity(dy > 0));
		context.waitTicks(4);
		context.takeScreenshot(name);
	}
}
