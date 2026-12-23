package de.brinkgame.poker;

import de.brinkgame.poker.engine.Phase;
import java.util.ArrayList;
import java.util.List;
import net.minecraft.core.BlockPos;
import net.minecraft.network.RegistryFriendlyByteBuf;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.ComponentSerialization;
import net.minecraft.network.codec.StreamCodec;
import net.minecraft.network.protocol.common.custom.CustomPacketPayload;

/**
 * Kompletter Spielstand aus Sicht eines Spielers.
 *
 * @param open  öffnet die Oberfläche; sonst wird nur eine bereits offene aktualisiert
 * @param seats immer acht Einträge, freie Plätze sind {@code null}
 * @param me    eigener Platz oder -1
 */
public record TableStatePayload(BlockPos pos, boolean open, Phase phase, int smallBlind, int bigBlind,
		List<SeatView> seats, List<Integer> community, int pot, int button, int actor, int timer, int me,
		int category, int toCall, boolean canRaise, int minRaise, int maxRaise, boolean canRebuy,
		List<Component> log) implements CustomPacketPayload {
	public static final Type<TableStatePayload> TYPE = new Type<>(BrinkPoker.id("state"));
	public static final StreamCodec<RegistryFriendlyByteBuf, TableStatePayload> CODEC =
			CustomPacketPayload.codec(TableStatePayload::write, TableStatePayload::read);

	public boolean myTurn() {
		return me >= 0 && me == actor;
	}

	private void write(RegistryFriendlyByteBuf buf) {
		buf.writeBlockPos(pos);
		buf.writeBoolean(open);
		buf.writeEnum(phase);
		buf.writeVarInt(smallBlind);
		buf.writeVarInt(bigBlind);
		buf.writeVarInt(seats.size());
		for (SeatView seat : seats) {
			buf.writeBoolean(seat != null);
			if (seat != null) {
				seat.write(buf);
			}
		}
		buf.writeVarInt(community.size());
		community.forEach(buf::writeByte);
		buf.writeVarInt(pot);
		buf.writeByte(button);
		buf.writeByte(actor);
		buf.writeVarInt(timer);
		buf.writeByte(me);
		buf.writeByte(category);
		buf.writeVarInt(toCall);
		buf.writeBoolean(canRaise);
		buf.writeVarInt(minRaise);
		buf.writeVarInt(maxRaise);
		buf.writeBoolean(canRebuy);
		buf.writeVarInt(log.size());
		log.forEach(line -> ComponentSerialization.TRUSTED_STREAM_CODEC.encode(buf, line));
	}

	private static TableStatePayload read(RegistryFriendlyByteBuf buf) {
		BlockPos pos = buf.readBlockPos();
		boolean open = buf.readBoolean();
		Phase phase = buf.readEnum(Phase.class);
		int smallBlind = buf.readVarInt();
		int bigBlind = buf.readVarInt();
		List<SeatView> seats = new ArrayList<>();
		for (int i = buf.readVarInt(); i > 0; i--) {
			seats.add(buf.readBoolean() ? SeatView.read(buf) : null);
		}
		List<Integer> community = new ArrayList<>();
		for (int i = buf.readVarInt(); i > 0; i--) {
			community.add((int) buf.readByte());
		}
		int pot = buf.readVarInt();
		int button = buf.readByte();
		int actor = buf.readByte();
		int timer = buf.readVarInt();
		int me = buf.readByte();
		int category = buf.readByte();
		int toCall = buf.readVarInt();
		boolean canRaise = buf.readBoolean();
		int minRaise = buf.readVarInt();
		int maxRaise = buf.readVarInt();
		boolean canRebuy = buf.readBoolean();
		List<Component> log = new ArrayList<>();
		for (int i = buf.readVarInt(); i > 0; i--) {
			log.add(ComponentSerialization.TRUSTED_STREAM_CODEC.decode(buf));
		}
		return new TableStatePayload(pos, open, phase, smallBlind, bigBlind, seats, community, pot, button, actor,
				timer, me, category, toCall, canRaise, minRaise, maxRaise, canRebuy, log);
	}

	@Override
	public Type<TableStatePayload> type() {
		return TYPE;
	}
}
