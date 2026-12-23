package de.brinkgame.poker.engine;

/**
 * Bewertet die beste Fünf-Karten-Hand aus fünf bis sieben Karten. Eine höhere Zahl schlägt eine
 * niedrigere, gleiche Zahlen teilen sich den Pot.
 */
public final class HandEvaluator {
	public static final int HIGH_CARD = 0;
	public static final int PAIR = 1;
	public static final int TWO_PAIR = 2;
	public static final int THREE_OF_A_KIND = 3;
	public static final int STRAIGHT = 4;
	public static final int FLUSH = 5;
	public static final int FULL_HOUSE = 6;
	public static final int FOUR_OF_A_KIND = 7;
	public static final int STRAIGHT_FLUSH = 8;
	public static final int ROYAL_FLUSH = 9;

	private static final int ACE = 12;

	private HandEvaluator() {
	}

	public static int category(int score) {
		int category = score >> 20;
		return category == STRAIGHT_FLUSH && ((score >> 16) & 15) == ACE ? ROYAL_FLUSH : category;
	}

	public static int evaluate(int[] cards, int count) {
		int[] suitMasks = new int[4];
		int[] suitCounts = new int[4];
		int[] rankCounts = new int[13];
		int rankMask = 0;
		for (int i = 0; i < count; i++) {
			int rank = Cards.rank(cards[i]);
			int suit = Cards.suit(cards[i]);
			suitMasks[suit] |= 1 << rank;
			suitCounts[suit]++;
			rankCounts[rank]++;
			rankMask |= 1 << rank;
		}

		int flushMask = 0;
		for (int suit = 0; suit < 4; suit++) {
			if (suitCounts[suit] >= 5) {
				flushMask = suitMasks[suit];
			}
		}
		if (flushMask != 0) {
			int high = straightHigh(flushMask);
			if (high >= 0) {
				return score(STRAIGHT_FLUSH, high, 0, 0, 0, 0);
			}
		}

		int four = -1;
		int three = -1;
		int secondThree = -1;
		int pair = -1;
		int secondPair = -1;
		for (int rank = ACE; rank >= 0; rank--) {
			switch (rankCounts[rank]) {
				case 4 -> four = Math.max(four, rank);
				case 3 -> {
					if (three < 0) {
						three = rank;
					} else if (secondThree < 0) {
						secondThree = rank;
					}
				}
				case 2 -> {
					if (pair < 0) {
						pair = rank;
					} else if (secondPair < 0) {
						secondPair = rank;
					}
				}
				default -> {
				}
			}
		}

		if (four >= 0) {
			return score(FOUR_OF_A_KIND, four, highest(rankMask & ~(1 << four)), 0, 0, 0);
		}
		int fullPair = Math.max(secondThree, pair);
		if (three >= 0 && fullPair >= 0) {
			return score(FULL_HOUSE, three, fullPair, 0, 0, 0);
		}
		if (flushMask != 0) {
			return kickers(FLUSH, 0, 0, flushMask, 5);
		}
		int straight = straightHigh(rankMask);
		if (straight >= 0) {
			return score(STRAIGHT, straight, 0, 0, 0, 0);
		}
		if (three >= 0) {
			return kickers(THREE_OF_A_KIND, three << 16, 1, rankMask & ~(1 << three), 2);
		}
		if (secondPair >= 0) {
			int rest = rankMask & ~(1 << pair) & ~(1 << secondPair);
			return score(TWO_PAIR, pair, secondPair, highest(rest), 0, 0);
		}
		if (pair >= 0) {
			return kickers(PAIR, pair << 16, 1, rankMask & ~(1 << pair), 3);
		}
		return kickers(HIGH_CARD, 0, 0, rankMask, 5);
	}

	private static int straightHigh(int mask) {
		for (int high = ACE; high >= 4; high--) {
			int run = 0b11111 << (high - 4);
			if ((mask & run) == run) {
				return high;
			}
		}
		int wheel = 1 << ACE | 0b1111;
		return (mask & wheel) == wheel ? 3 : -1;
	}

	private static int highest(int mask) {
		return mask == 0 ? 0 : 31 - Integer.numberOfLeadingZeros(mask);
	}

	private static int kickers(int category, int prefix, int used, int mask, int amount) {
		int value = category << 20 | prefix;
		int rest = mask;
		for (int i = 0; i < amount && rest != 0; i++) {
			int rank = highest(rest);
			rest &= ~(1 << rank);
			value |= rank << (16 - 4 * (used + i));
		}
		return value;
	}

	private static int score(int category, int a, int b, int c, int d, int e) {
		return category << 20 | a << 16 | b << 12 | c << 8 | d << 4 | e;
	}
}
