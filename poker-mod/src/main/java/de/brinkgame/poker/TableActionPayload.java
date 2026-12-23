package de.brinkgame.poker;

import net.minecraft.core.BlockPos;
import net.minecraft.network.FriendlyByteBuf;
import net.minecraft.network.codec.StreamCodec;
import net.minecraft.network.protocol.common.custom.CustomPacketPayload;

/** @param amount Gesamteinsatz in dieser Setzrunde, nur bei {@link TableAction#RAISE} */
public record TableActionPayload(BlockPos pos, TableAction action, int amount) implements CustomPacketPayload {
	public static final Type<TableActionPayload> TYPE = new Type<>(BrinkPoker.id("action"));
	public static final StreamCodec<FriendlyByteBuf, TableActionPayload> CODEC = CustomPacketPayload.codec(
			TableActionPayload::write,
			buf -> new TableActionPayload(buf.readBlockPos(), buf.readEnum(TableAction.class), buf.readVarInt()));

	private void write(FriendlyByteBuf buf) {
		buf.writeBlockPos(pos);
		buf.writeEnum(action);
		buf.writeVarInt(amount);
	}

	@Override
	public Type<TableActionPayload> type() {
		return TYPE;
	}
}
