package de.brinkgame.poker.engine;

/**
 * Karten sind Zahlen von 0 bis 51: Rang = karte % 13 (0 = Zwei, 12 = Ass), Farbe = karte / 13.
 */
public final class Cards {
	public static final int NONE = -1;
	public static final int HIDDEN = -2;
	public static final int DECK_SIZE = 52;

	private static final String RANKS = "23456789TJQKA";
	private static final String SUITS = "shdc";

	private Cards() {
	}

	public static int rank(int card) {
		return card % 13;
	}

	/** 0 = Pik, 1 = Herz, 2 = Karo, 3 = Kreuz. */
	public static int suit(int card) {
		return card / 13;
	}

	/** Liest Kurzschreibweise wie "As" oder "Td". */
	public static int parse(String text) {
		int rank = RANKS.indexOf(text.charAt(0));
		int suit = SUITS.indexOf(text.charAt(1));
		if (text.length() != 2 || rank < 0 || suit < 0) {
			throw new IllegalArgumentException("Unbekannte Karte: " + text);
		}
		return suit * 13 + rank;
	}
}
