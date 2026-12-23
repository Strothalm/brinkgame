package de.brinkgame.poker.engine;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Arrays;
import org.junit.jupiter.api.Test;

class HandEvaluatorTest {
	private static int eval(String cards) {
		int[] parsed = Arrays.stream(cards.split(" ")).mapToInt(Cards::parse).toArray();
		return HandEvaluator.evaluate(parsed, parsed.length);
	}

	private static void beats(String better, String worse) {
		assertTrue(eval(better) > eval(worse), better + " muss " + worse + " schlagen");
	}

	/** Zählt alle 2.598.960 Fünf-Karten-Hände und vergleicht mit den bekannten Häufigkeiten. */
	@Test
	void allFiveCardHandsHaveKnownFrequencies() {
		long[] counts = new long[10];
		int[] h = new int[5];
		for (h[0] = 0; h[0] < 52; h[0]++) {
			for (h[1] = h[0] + 1; h[1] < 52; h[1]++) {
				for (h[2] = h[1] + 1; h[2] < 52; h[2]++) {
					for (h[3] = h[2] + 1; h[3] < 52; h[3]++) {
						for (h[4] = h[3] + 1; h[4] < 52; h[4]++) {
							counts[HandEvaluator.category(HandEvaluator.evaluate(h, 5))]++;
						}
					}
				}
			}
		}
		assertArrayEquals(new long[] {1302540, 1098240, 123552, 54912, 10200, 5108, 3744, 624, 36, 4}, counts);
	}

	/** Die Bewertung von sieben Karten muss der besten der 21 Fünfer-Kombinationen entsprechen. */
	@Test
	void sevenCardsEqualBestFive() {
		java.util.Random random = new java.util.Random(7);
		for (int run = 0; run < 100_000; run++) {
			int[] seven = random.ints(0, 52).distinct().limit(7).toArray();
			int best = 0;
			for (int a = 0; a < 7; a++) {
				for (int b = a + 1; b < 7; b++) {
					int[] five = new int[5];
					int n = 0;
					for (int i = 0; i < 7; i++) {
						if (i != a && i != b) {
							five[n++] = seven[i];
						}
					}
					best = Math.max(best, HandEvaluator.evaluate(five, 5));
				}
			}
			assertEquals(best, HandEvaluator.evaluate(seven, 7), Arrays.toString(seven));
		}
	}

	@Test
	void kickersDecide() {
		beats("As Ah Kd 5c 4s", "Ac Ad Qd 5h 4h");
		beats("As Ah 3d 3c 4s", "Ks Kh Qd Qc Js");
		beats("2s 2h 2d 3c 3s", "As Ks Qs Js 9s");
		beats("6s 5h 4d 3c 2s", "As 2h 3d 4c 5s");
		beats("Ah Qd 9s 5c 3h", "Ad Qh 9c 5s 2d");
		assertEquals(eval("As Kd 7h 7c 2s"), eval("Ah Kc 7s 7d 2h"));
	}
}
