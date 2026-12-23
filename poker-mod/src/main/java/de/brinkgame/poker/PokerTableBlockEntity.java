package de.brinkgame.poker;

import de.brinkgame.poker.engine.Cards;
import de.brinkgame.poker.engine.GameListener;
import de.brinkgame.poker.engine.Phase;
import de.brinkgame.poker.engine.PokerGame;
import de.brinkgame.poker.engine.Seat;
import de.brinkgame.poker.engine.SeatAction;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Deque;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import net.fabricmc.fabric.api.networking.v1.ServerPlayNetworking;
import net.minecraft.core.BlockPos;
import net.minecraft.network.chat.Component;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.sounds.SoundEvent;
import net.minecraft.sounds.SoundEvents;
import net.minecraft.sounds.SoundSource;
import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.block.state.BlockState;

/**
 * Verbindet das Spiel mit der Welt. Der Server rechnet alles; Clients bekommen nur, was sie sehen dürfen.
 * Gespielt wird um Spielchips ohne Gegenwert, deshalb wird nichts gespeichert.
 */
public final class PokerTableBlockEntity extends BlockEntity implements GameListener {
	private static final int SMALL_BLIND = 10;
	private static final int BIG_BLIND = 20;
	private static final int BUY_IN = 100 * BIG_BLIND;
	private static final double MAX_DISTANCE = 8.0;
	private static final int LOG_LINES = 8;
	private static final List<String> BOT_NAMES = List.of("Alex", "Ari", "Efe", "Kai", "Makena", "Noor", "Sunny", "Zuri");

	private final PokerGame game = new PokerGame(SMALL_BLIND, BIG_BLIND, new SecureRandom(), this);
	private final Set<UUID> viewers = new HashSet<>();
	private final Deque<Component> log = new ArrayDeque<>();
	private int sentRevision = -1;

	public PokerTableBlockEntity(BlockPos pos, BlockState state) {
		super(BrinkPoker.TABLE_ENTITY, pos, state);
	}

	void open(ServerPlayer player) {
		if (!ServerPlayNetworking.canSend(player, TableStatePayload.TYPE)) {
			player.displayClientMessage(Component.literal("Für den Pokertisch brauchst du die Mod \"Brinkgame Poker\"."), true);
			return;
		}
		viewers.add(player.getUUID());
		ServerPlayNetworking.send(player, view(player, true));
	}

	void serverTick() {
		if (viewers.isEmpty() && game.humans() == 0 && game.bots() == 0) {
			return;
		}
		viewers.removeIf(id -> present(id) == null);
		for (int i = 0; i < PokerGame.SEATS; i++) {
			Seat seat = game.seat(i);
			if (seat != null && !seat.bot && !seat.left() && present(seat.id) == null) {
				game.leave(i);
			}
		}
		if (game.humans() == 0 && game.bots() > 0) {
			while (removeBot()) {
				// Bots spielen nicht ohne Menschen weiter.
			}
		}
		game.tick();
		if (game.revision() != sentRevision) {
			sentRevision = game.revision();
			broadcast();
		}
	}

	private void broadcast() {
		Set<UUID> receivers = new HashSet<>(viewers);
		for (int i = 0; i < PokerGame.SEATS; i++) {
			Seat seat = game.seat(i);
			if (seat != null && !seat.bot && !seat.left()) {
				receivers.add(seat.id);
			}
		}
		for (UUID id : receivers) {
			ServerPlayer player = present(id);
			if (player != null) {
				ServerPlayNetworking.send(player, view(player, false));
			}
		}
	}

	/** Der Spieler, sofern er online, am Leben und in der Nähe des Tisches ist. */
	private ServerPlayer present(UUID id) {
		ServerPlayer player = ((ServerLevel) level).getServer().getPlayerList().getPlayer(id);
		return player != null && inReach(player) ? player : null;
	}

	private boolean inReach(ServerPlayer player) {
		return player.isAlive() && !player.hasDisconnected() && player.level() == level
				&& player.distanceToSqr(worldPosition.getCenter()) <= MAX_DISTANCE * MAX_DISTANCE;
	}

	static void handle(ServerPlayer player, TableActionPayload payload) {
		if (player.level().isLoaded(payload.pos())
				&& player.level().getBlockEntity(payload.pos()) instanceof PokerTableBlockEntity table
				&& table.inReach(player)) {
			table.handle(player, payload.action(), payload.amount());
		}
	}

	private void handle(ServerPlayer player, TableAction action, int amount) {
		int seat = game.findSeat(player.getUUID());
		if (action == TableAction.CLOSE) {
			viewers.remove(player.getUUID());
			return;
		}
		if (action == TableAction.SIT) {
			if (!player.isSpectator()) {
				game.join(player.getUUID(), player.getGameProfile().name(), false, BUY_IN);
			}
			return;
		}
		if (seat < 0 || game.seat(seat).left()) {
			return;
		}
		switch (action) {
			case STAND_UP -> game.leave(seat);
			case REBUY -> game.rebuy(seat, BUY_IN);
			case ADD_BOT -> addBot();
			case REMOVE_BOT -> removeBot();
			case FOLD -> game.act(seat, SeatAction.FOLD, 0);
			case CHECK -> game.act(seat, SeatAction.CHECK, 0);
			case CALL -> game.act(seat, SeatAction.CALL, 0);
			case RAISE -> game.act(seat, SeatAction.RAISE, amount);
			default -> {
			}
		}
	}

	private void addBot() {
		for (String name : BOT_NAMES) {
			UUID id = botId(name);
			if (game.findSeat(id) < 0) {
				game.join(id, name, true, BUY_IN);
				return;
			}
		}
	}

	private boolean removeBot() {
		for (int i = PokerGame.SEATS - 1; i >= 0; i--) {
			Seat seat = game.seat(i);
			if (seat != null && seat.bot && !seat.left()) {
				game.leave(i);
				return true;
			}
		}
		return false;
	}

	private static UUID botId(String name) {
		return UUID.nameUUIDFromBytes(("brinkpoker:" + name).getBytes(StandardCharsets.UTF_8));
	}

	private TableStatePayload view(ServerPlayer viewer, boolean open) {
		int me = game.findSeat(viewer.getUUID());
		if (me >= 0 && game.seat(me).left()) {
			me = -1;
		}
		List<SeatView> seats = new ArrayList<>();
		for (int i = 0; i < PokerGame.SEATS; i++) {
			Seat seat = game.seat(i);
			seats.add(seat == null ? null : seatView(seat, i == me));
		}
		boolean myTurn = me >= 0 && me == game.actor();
		return new TableStatePayload(worldPosition, open, game.phase(), game.smallBlind(), game.bigBlind(), seats,
				Arrays.stream(game.community()).boxed().toList(), game.pot(), game.button(), game.actor(), Math.max(0, game.timer()), me,
				me >= 0 ? game.currentCategory(me) : -1, myTurn ? game.toCall(me) : 0, myTurn && game.canRaise(me),
				myTurn ? game.minRaiseTo(me) : 0, myTurn ? game.maxRaiseTo(me) : 0, game.canRebuy(me), List.copyOf(log));
	}

	private SeatView seatView(Seat seat, boolean own) {
		boolean visible = own || game.cardsOpen() && seat.contesting();
		int hidden = seat.contesting() ? Cards.HIDDEN : Cards.NONE;
		return new SeatView(seat.id, seat.name, seat.bot, seat.chips(), seat.bet(), seat.inHand(), seat.folded(),
				seat.lastAction(), visible ? seat.hole(0) : hidden, visible ? seat.hole(1) : hidden, seat.won(), seat.category());
	}

	// --- Meldungen aus dem Spiel -------------------------------------------------------------

	private void log(String key, Object... args) {
		log.addLast(Component.translatable("brinkpoker.log." + key, args));
		while (log.size() > LOG_LINES) {
			log.removeFirst();
		}
	}

	private void sound(SoundEvent sound, float volume, float pitch) {
		level.playSound(null, worldPosition, sound, SoundSource.BLOCKS, volume, pitch);
	}

	@Override
	public void joined(Seat seat) {
		log("join", seat.name);
	}

	@Override
	public void leftTable(Seat seat) {
		log("leave", seat.name);
	}

	@Override
	public void handStarted(int number) {
		log("hand", number);
		sound(SoundEvents.BOOK_PAGE_TURN, 0.8F, 1.2F);
	}

	@Override
	public void acted(Seat seat, SeatAction action, int amount) {
		log(action.name().toLowerCase(Locale.ROOT), seat.name, amount);
		switch (action) {
			case FOLD -> sound(SoundEvents.BOOK_PAGE_TURN, 0.4F, 0.8F);
			case CHECK -> sound(SoundEvents.WOOD_HIT, 0.5F, 1.2F);
			default -> sound(SoundEvents.CHAIN_PLACE, 0.5F, 1.7F);
		}
	}

	@Override
	public void streetDealt(Phase phase) {
		log(phase.name().toLowerCase(Locale.ROOT));
		sound(SoundEvents.BOOK_PAGE_TURN, 0.8F, 1.4F);
	}

	@Override
	public void won(Seat seat, int amount, int category) {
		if (category < 0) {
			log("win", seat.name, amount);
		} else {
			log("win_with", seat.name, amount, Component.translatable("brinkpoker.hand." + category));
		}
		sound(SoundEvents.PLAYER_LEVELUP, 0.3F, 1.5F);
	}

	@Override
	public void cashOut(Seat seat, int amount) {
		// Spielchips haben keinen Gegenwert und verfallen beim Aufstehen.
	}
}
