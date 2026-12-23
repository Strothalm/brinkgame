package de.brinkgame.poker.engine;

import java.util.random.RandomGenerator;

/**
 * Einfacher Computergegner. Er schätzt seine Gewinnchance durch zufälliges Zu-Ende-Spielen und kennt
 * dabei nur seine eigenen Karten und den Tisch.
 */
final class BotBrain {
	private static final int SIMULATIONS = 250;

	private BotBrain() {
	}

	static void act(PokerGame game, int index, RandomGenerator random) {
		Seat seat = game.seat(index);
		int opponents = game.contenders() - 1;
		double equity = equity(seat, game.community(), opponents, random);
		double strength = equity * (opponents + 1); // 1,0 = durchschnittliche Hand
		int toCall = game.toCall(index);
		int pot = game.pot();
		double roll = random.nextDouble();

		boolean wantsRaise;
		if (toCall == 0) {
			wantsRaise = strength > 1.35 && roll < 0.65 || roll < 0.07;
		} else {
			wantsRaise = strength > 1.7 && roll < 0.55 || equity > 0.85 || strength > 1.0 && roll < 0.04;
		}
		if (wantsRaise && game.canRaise(index)) {
			int size = (int) (pot * (0.4 + random.nextDouble() * 0.6));
			int raiseTo = seat.bet() + toCall + size;
			raiseTo = Math.clamp(raiseTo, game.minRaiseTo(index), game.maxRaiseTo(index));
			boolean bigCommitment = raiseTo - seat.bet() > seat.chips() / 2;
			if ((!bigCommitment || equity > 0.65) && game.act(index, SeatAction.RAISE, raiseTo)) {
				return;
			}
		}
		if (toCall == 0) {
			game.act(index, SeatAction.CHECK, 0);
			return;
		}
		double potOdds = (double) toCall / (pot + toCall);
		double caution = toCall > seat.chips() / 2 ? 0.08 : 0.0;
		boolean call = equity > potOdds + caution || toCall <= game.bigBlind() && roll < 0.35;
		game.act(index, call ? SeatAction.CALL : SeatAction.FOLD, 0);
	}

	static double equity(Seat seat, int[] board, int opponents, RandomGenerator random) {
		boolean[] known = new boolean[Cards.DECK_SIZE];
		known[seat.hole(0)] = true;
		known[seat.hole(1)] = true;
		for (int card : board) {
			known[card] = true;
		}
		int[] rest = new int[Cards.DECK_SIZE];
		int restCount = 0;
		for (int card = 0; card < Cards.DECK_SIZE; card++) {
			if (!known[card]) {
				rest[restCount++] = card;
			}
		}
		int[] hand = new int[7];
		System.arraycopy(board, 0, hand, 0, board.length);
		int needed = 5 - board.length + 2 * opponents;
		double wins = 0;
		for (int run = 0; run < SIMULATIONS; run++) {
			for (int i = 0; i < needed; i++) {
				int other = i + random.nextInt(restCount - i);
				int card = rest[i];
				rest[i] = rest[other];
				rest[other] = card;
			}
			int position = 0;
			for (int i = board.length; i < 5; i++) {
				hand[i] = rest[position++];
			}
			hand[5] = seat.hole(0);
			hand[6] = seat.hole(1);
			int own = HandEvaluator.evaluate(hand, 7);
			int ties = 1;
			boolean beaten = false;
			for (int i = 0; i < opponents && !beaten; i++) {
				hand[5] = rest[position++];
				hand[6] = rest[position++];
				int other = HandEvaluator.evaluate(hand, 7);
				beaten = other > own;
				if (other == own) {
					ties++;
				}
			}
			if (!beaten) {
				wins += 1.0 / ties;
			}
		}
		return wins / SIMULATIONS;
	}
}
