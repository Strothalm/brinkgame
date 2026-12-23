package de.brinkgame.poker.engine;

public interface GameListener {
	void joined(Seat seat);

	void leftTable(Seat seat);

	void handStarted(int number);

	void acted(Seat seat, SeatAction action, int amount);

	void streetDealt(Phase phase);

	/** @param category Handkategorie aus {@link HandEvaluator} oder -1, wenn alle anderen gepasst haben */
	void won(Seat seat, int amount, int category);

	/** Diese Chips verlassen den Tisch und gehören dem Spieler. */
	void cashOut(Seat seat, int amount);
}
