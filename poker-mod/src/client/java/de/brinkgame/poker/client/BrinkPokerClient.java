package de.brinkgame.poker.client;

import de.brinkgame.poker.TableStatePayload;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.networking.v1.ClientPlayConnectionEvents;
import net.fabricmc.fabric.api.client.networking.v1.ClientPlayNetworking;
import net.minecraft.client.Minecraft;
import net.minecraft.client.resources.sounds.SimpleSoundInstance;
import net.minecraft.network.chat.Component;
import net.minecraft.sounds.SoundEvents;

public final class BrinkPokerClient implements ClientModInitializer {
	private static boolean wasMyTurn;

	@Override
	public void onInitializeClient() {
		ClientPlayNetworking.registerGlobalReceiver(TableStatePayload.TYPE, (state, context) -> receive(context.client(), state));
		ClientPlayConnectionEvents.DISCONNECT.register((handler, client) -> wasMyTurn = false);
	}

	private static void receive(Minecraft client, TableStatePayload state) {
		boolean visible = true;
		if (client.screen instanceof PokerScreen screen && screen.shows(state.pos())) {
			screen.update(state);
		} else if (state.open()) {
			client.setScreen(new PokerScreen(state));
		} else {
			visible = false;
		}
		if (state.myTurn() && !wasMyTurn) {
			client.getSoundManager().play(SimpleSoundInstance.forUI(SoundEvents.NOTE_BLOCK_BELL, 1.4F));
			if (!visible && client.player != null) {
				client.player.displayClientMessage(Component.translatable("brinkpoker.your_turn_far"), true);
			}
		}
		wasMyTurn = state.myTurn();
	}
}
