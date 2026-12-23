package de.brinkgame.poker.engine;

public enum Phase {
	WAITING, PREFLOP, FLOP, TURN, RIVER, SHOWDOWN;

	public boolean betting() {
		return this != WAITING && this != SHOWDOWN;
	}
}
