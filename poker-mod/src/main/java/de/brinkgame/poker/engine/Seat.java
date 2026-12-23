package de.brinkgame.poker.engine;

import java.util.UUID;

/** Ein besetzter Platz am Tisch. Zustand ändert nur {@link PokerGame}. */
public final class Seat {
	public final UUID id;
	public final String name;
	public final boolean bot;

	int chips;
	final int[] hole = {Cards.NONE, Cards.NONE};
	boolean inHand;
	boolean folded;
	boolean allIn;
	/** Hat den Tisch verlassen; der Platz wird nach der Hand frei. */
	boolean left;
	int bet;
	int committed;
	boolean acted;
	int actedLevel;
	int timeouts;
	SeatAction lastAction = SeatAction.NONE;
	int won;
	int category = -1;

	Seat(UUID id, String name, boolean bot, int chips) {
		this.id = id;
		this.name = name;
		this.bot = bot;
		this.chips = chips;
	}

	public int chips() {
		return chips;
	}

	public int bet() {
		return bet;
	}

	/** Chips, die dem Spieler gehören, wenn die laufende Hand abgebrochen würde. */
	public int refundable() {
		return chips + committed;
	}

	public int hole(int index) {
		return hole[index];
	}

	public boolean contesting() {
		return inHand && !folded;
	}

	public boolean inHand() {
		return inHand;
	}

	public boolean folded() {
		return folded;
	}

	public boolean allIn() {
		return allIn;
	}

	public boolean left() {
		return left;
	}

	public SeatAction lastAction() {
		return lastAction;
	}

	public int won() {
		return won;
	}

	public int category() {
		return category;
	}
}
