package de.brinkgame.poker.engine;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.HashSet;
import java.util.Random;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class PokerGameTest {
	private final Recorder recorder = new Recorder();
	private PokerGame game;
	/** Sitze in Spielreihenfolge, der erste ist der Dealer. */
	private int[] order;

	private void start(long seed, int... stacks) {
		game = new PokerGame(5, 10, new Random(seed), recorder);
		UUID[] ids = new UUID[stacks.length];
		for (int i = 0; i < stacks.length; i++) {
			ids[i] = new UUID(0, i);
			game.join(ids[i], "P" + i, false, 1);
		}
		game.startHand();
		order = new int[stacks.length];
		int index = game.button();
		for (int i = 0; i < stacks.length; i++) {
			order[i] = index;
			do {
				index = (index + 1) % PokerGame.SEATS;
			} while (game.seat(index) == null);
		}
		// Neu mit den gewünschten Stacks, damit order[i] genau stacks[i] besitzt.
		PokerGame probe = game;
		int[] seatOrder = order;
		game = new PokerGame(5, 10, new Random(seed), recorder);
		for (int i = 0; i < stacks.length; i++) {
			int seat = probe.findSeat(ids[i]);
			for (int k = 0; k < seatOrder.length; k++) {
				if (seatOrder[k] == seat) {
					game.join(ids[i], "P" + i, false, stacks[k]);
				}
			}
		}
		recorder.cashed = 0;
		game.startHand();
		assertEquals(order[0], game.button());
	}

	private void act(int player, SeatAction action, int raiseTo) {
		assertEquals(order[player], game.actor(), "Falscher Spieler ist dran");
		assertTrue(game.act(order[player], action, raiseTo));
	}

	private void hole(int player, String a, String b) {
		game.rigHole(order[player], Cards.parse(a), Cards.parse(b));
	}

	private void board(String... cards) {
		int[] parsed = new int[5];
		for (int i = 0; i < 5; i++) {
			parsed[i] = Cards.parse(cards[i]);
		}
		game.rigBoard(parsed);
	}

	private void runToShowdown() {
		for (int i = 0; i < 1000 && game.phase() != Phase.SHOWDOWN; i++) {
			game.tick();
		}
		assertEquals(Phase.SHOWDOWN, game.phase());
	}

	private int chips(int player) {
		return game.seat(order[player]).chips();
	}

	@Test
	void headsUpDealerPostsSmallBlindAndActsFirstOnlyPreflop() {
		start(1, 1000, 1000);
		assertEquals(5, game.seat(order[0]).bet());
		assertEquals(10, game.seat(order[1]).bet());
		act(0, SeatAction.CALL, 0);
		act(1, SeatAction.CHECK, 0);
		assertEquals(Phase.FLOP, game.phase());
		assertEquals(3, game.community().length);
		act(1, SeatAction.CHECK, 0);
		act(0, SeatAction.CHECK, 0);
		assertEquals(Phase.TURN, game.phase());
	}

	@Test
	void bigBlindMayRaiseAfterCalls() {
		start(2, 1000, 1000, 1000);
		act(0, SeatAction.CALL, 0);
		act(1, SeatAction.CALL, 0);
		assertEquals(order[2], game.actor());
		assertTrue(game.canRaise(order[2]));
		act(2, SeatAction.RAISE, 30);
		assertEquals(20, game.toCall(order[0]));
	}

	@Test
	void sidePotsGoToTheRightPlayers() {
		start(3, 100, 300, 1000);
		hole(0, "As", "Ah");
		hole(1, "Ks", "Kh");
		hole(2, "Qs", "Qh");
		board("2c", "7d", "9c", "3d", "4h");
		act(0, SeatAction.RAISE, 100);
		act(1, SeatAction.RAISE, 300);
		act(2, SeatAction.CALL, 0);
		runToShowdown();
		assertEquals(300, chips(0));
		assertEquals(400, chips(1));
		assertEquals(700, chips(2));
	}

	@Test
	void uncalledChipsComeBack() {
		start(4, 1000, 200);
		hole(0, "2s", "7h");
		hole(1, "As", "Ah");
		board("Kc", "Qd", "9c", "3d", "4h");
		act(0, SeatAction.RAISE, 1000);
		act(1, SeatAction.CALL, 0);
		runToShowdown();
		assertEquals(800, chips(0));
		assertEquals(400, chips(1));
	}

	@Test
	void splitPotGivesOddChipToTheLeftOfTheDealer() {
		start(5, 1000, 1000, 1000);
		hole(1, "As", "Kh");
		hole(2, "Ad", "Kc");
		board("Qs", "Jd", "Tc", "2d", "3h");
		act(0, SeatAction.RAISE, 25);
		act(1, SeatAction.CALL, 0);
		act(2, SeatAction.CALL, 0);
		act(1, SeatAction.CHECK, 0);
		act(2, SeatAction.CHECK, 0);
		act(0, SeatAction.FOLD, 0);
		for (int street = 0; street < 2; street++) {
			act(1, SeatAction.CHECK, 0);
			act(2, SeatAction.CHECK, 0);
		}
		assertEquals(Phase.SHOWDOWN, game.phase());
		assertEquals(1013, chips(1));
		assertEquals(1012, chips(2));
	}

	@Test
	void shortAllInDoesNotReopenTheBetting() {
		start(6, 1000, 1000, 130);
		act(0, SeatAction.RAISE, 100);
		act(1, SeatAction.CALL, 0);
		act(2, SeatAction.RAISE, 130);
		assertEquals(order[0], game.actor());
		assertFalse(game.canRaise(order[0]));
		assertFalse(game.act(order[0], SeatAction.RAISE, 500));
		act(0, SeatAction.CALL, 0);
		assertFalse(game.canRaise(order[1]));
	}

	@Test
	void fullRaiseReopensTheBetting() {
		start(6, 1000, 1000, 1000);
		act(0, SeatAction.RAISE, 100);
		act(1, SeatAction.CALL, 0);
		act(2, SeatAction.RAISE, 300);
		assertTrue(game.canRaise(order[0]));
		assertEquals(500, game.minRaiseTo(order[0]));
	}

	@Test
	void illegalMovesAreRejected() {
		start(7, 1000, 1000, 1000);
		int actor = order[0];
		assertFalse(game.act(order[1], SeatAction.CALL, 0));
		assertFalse(game.act(actor, SeatAction.CHECK, 0));
		assertFalse(game.act(actor, SeatAction.RAISE, 15));
		assertFalse(game.act(actor, SeatAction.RAISE, 1001));
		assertFalse(game.act(actor, SeatAction.RAISE, -50));
		assertFalse(game.act(actor, SeatAction.ALL_IN, 0));
		assertFalse(game.act(-1, SeatAction.FOLD, 0));
		assertEquals(15, game.pot());
		assertEquals(actor, game.actor());
	}

	@Test
	void everybodyFoldsToBigBlind() {
		start(8, 1000, 1000, 1000);
		act(0, SeatAction.FOLD, 0);
		act(1, SeatAction.FOLD, 0);
		assertEquals(Phase.SHOWDOWN, game.phase());
		assertFalse(game.cardsOpen());
		assertEquals(1005, chips(2));
	}

	@Test
	void leavingFoldsAndPaysOutTheRemainingStack() {
		start(9, 1000, 1000, 1000);
		act(0, SeatAction.RAISE, 50);
		game.leave(order[0]);
		assertEquals(950, recorder.cashed);
		assertEquals(order[1], game.actor());
		game.leave(order[1]);
		assertEquals(950 + 995, recorder.cashed);
		assertEquals(Phase.SHOWDOWN, game.phase());
		assertEquals(1055, chips(2));
		for (int i = 0; i < 300; i++) {
			game.tick();
		}
		assertNull(game.seat(order[0]));
	}

	@Test
	void leavingAfterAllInStillWins() {
		start(10, 500, 500);
		hole(0, "As", "Ah");
		hole(1, "7s", "2h");
		board("Kc", "Qd", "9c", "3d", "4h");
		act(0, SeatAction.RAISE, 500);
		act(1, SeatAction.CALL, 0);
		game.leave(order[0]);
		assertEquals(0, recorder.cashed);
		runToShowdown();
		assertEquals(1000, recorder.cashed);
	}

	@Test
	void absentPlayerIsStoodUpAfterTwoTimeouts() {
		start(11, 1000, 1000);
		for (int i = 0; i < 6 * PokerGame.ACTION_TICKS && game.humans() == 2; i++) {
			game.tick();
		}
		assertEquals(1, game.humans());
		assertTrue(recorder.cashed > 900);
	}

	/** Zufällige Züge, Aufstehen und Hinsetzen: Es darf nie ein Chip entstehen oder verschwinden. */
	@Test
	void chipsAreConservedInRandomGames() {
		for (int seed = 0; seed < 400; seed++) {
			Random random = new Random(seed);
			Recorder bank = new Recorder();
			game = new PokerGame(5, 10, new Random(seed * 31L), bank);
			long broughtIn = 0;
			int nextId = 0;
			int hands = 0;
			for (int step = 0; step < 4000; step++) {
				if (random.nextInt(60) == 0) {
					int chips = 1 + random.nextInt(400);
					if (game.join(new UUID(1, nextId++), "R", false, chips) >= 0) {
						broughtIn += chips;
					}
				}
				if (random.nextInt(150) == 0) {
					game.leave(random.nextInt(PokerGame.SEATS));
				}
				int actor = game.actor();
				if (actor >= 0) {
					randomMove(random, actor);
				} else {
					game.tick();
				}
				hands = Math.max(hands, bank.hands);
				assertEquals(broughtIn, bank.cashed + onTable(), "Seed " + seed + ", Schritt " + step);
				checkCards();
			}
			assertTrue(hands > 5, "Spiel hängt bei Seed " + seed);
		}
	}

	private void randomMove(Random random, int actor) {
		Seat seat = game.seat(actor);
		assertNotNull(seat);
		assertFalse(seat.left());
		assertTrue(seat.chips() > 0);
		int roll = random.nextInt(10);
		if (roll < 3 && game.canRaise(actor)) {
			int min = game.minRaiseTo(actor);
			int max = game.maxRaiseTo(actor);
			int to = roll == 0 ? max : min + random.nextInt(max - min + 1);
			assertTrue(game.act(actor, SeatAction.RAISE, to));
		} else if (roll == 3) {
			assertTrue(game.act(actor, SeatAction.FOLD, 0));
		} else {
			assertTrue(game.act(actor, game.toCall(actor) == 0 ? SeatAction.CHECK : SeatAction.CALL, 0));
		}
	}

	private long onTable() {
		long sum = 0;
		for (int i = 0; i < PokerGame.SEATS; i++) {
			if (game.seat(i) != null) {
				assertTrue(game.seat(i).chips() >= 0);
				sum += game.seat(i).refundable();
			}
		}
		return sum;
	}

	private void checkCards() {
		Set<Integer> seen = new HashSet<>();
		for (int card : game.community()) {
			assertTrue(seen.add(card));
		}
		for (int i = 0; i < PokerGame.SEATS; i++) {
			if (game.seat(i) != null && game.seat(i).inHand()) {
				assertTrue(seen.add(game.seat(i).hole(0)));
				assertTrue(seen.add(game.seat(i).hole(1)));
			}
		}
	}

	@Test
	void botsPlayManyHandsOnTheirOwn() {
		Recorder log = new Recorder();
		game = new PokerGame(10, 20, new Random(99), log);
		for (int i = 0; i < 5; i++) {
			game.join(new UUID(2, i), "Bot" + i, true, 2000);
		}
		for (int i = 0; i < 200_000; i++) {
			game.tick();
		}
		assertTrue(log.hands > 100, "Nur " + log.hands + " Hände");
		assertTrue(log.showdowns > 10, "Nur " + log.showdowns + " Showdowns");
		assertTrue(log.foldWins > 10, "Nur " + log.foldWins + " Siege durch Passen");
	}

	private static final class Recorder implements GameListener {
		long cashed;
		int hands;
		int showdowns;
		int foldWins;

		@Override
		public void joined(Seat seat) {
		}

		@Override
		public void leftTable(Seat seat) {
		}

		@Override
		public void handStarted(int number) {
			hands++;
		}

		@Override
		public void acted(Seat seat, SeatAction action, int amount) {
		}

		@Override
		public void streetDealt(Phase phase) {
		}

		@Override
		public void won(Seat seat, int amount, int category) {
			if (category < 0) {
				foldWins++;
			} else {
				showdowns++;
			}
		}

		@Override
		public void cashOut(Seat seat, int amount) {
			cashed += amount;
		}
	}
}
