package de.brinkgame.poker;

import de.brinkgame.poker.engine.SeatAction;
import java.util.UUID;
import net.minecraft.network.FriendlyByteBuf;

/** Ein Platz, wie ihn ein bestimmter Zuschauer sehen darf. Fremde Karten sind {@code Cards.HIDDEN}. */
public record SeatView(UUID id, String name, boolean bot, int chips, int bet, boolean inHand, boolean folded,
		SeatAction action, int card1, int card2, int won, int category) {

	static SeatView read(FriendlyByteBuf buf) {
		return new SeatView(buf.readUUID(), buf.readUtf(), buf.readBoolean(), buf.readVarInt(), buf.readVarInt(),
				buf.readBoolean(), buf.readBoolean(), buf.readEnum(SeatAction.class), buf.readByte(), buf.readByte(),
				buf.readVarInt(), buf.readByte());
	}

	void write(FriendlyByteBuf buf) {
		buf.writeUUID(id);
		buf.writeUtf(name);
		buf.writeBoolean(bot);
		buf.writeVarInt(chips);
		buf.writeVarInt(bet);
		buf.writeBoolean(inHand);
		buf.writeBoolean(folded);
		buf.writeEnum(action);
		buf.writeByte(card1);
		buf.writeByte(card2);
		buf.writeVarInt(won);
		buf.writeByte(category);
	}
}
