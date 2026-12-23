package de.brinkgame.poker.engine;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import java.util.random.RandomGenerator;

/**
 * No-Limit Texas Hold'em für bis zu acht Plätze, ohne jede Minecraft-Abhängigkeit.
 * {@link #tick()} wird zwanzigmal pro Sekunde aufgerufen und treibt Pausen, Bedenkzeit und Bots an.
 */
public final class PokerGame {
	public static final int SEATS = 8;
	public static final int ACTION_TICKS = 30 * 20;
	static final int START_TICKS = 3 * 20;
	static final int RUNOUT_TICKS = 35;
	static final int SHOWDOWN_TICKS = 7 * 20;
	static final int FOLD_WIN_TICKS = 3 * 20;
	static final int MAX_TIMEOUTS = 2;

	private final Seat[] seats = new Seat[SEATS];
	private final RandomGenerator random;
	private final GameListener listener;
	private final int[] deck = new int[Cards.DECK_SIZE];
	private int deckPosition;
	private final int[] community = new int[5];
	private int communityCount;

	private int smallBlind;
	private int bigBlind;
	private Phase phase = Phase.WAITING;
	private int button = -1;
	private int actor = -1;
	private int currentBet;
	private int minRaise;
	private int timer;
	private int botDelay;
	private boolean runout;
	private boolean cardsOpen;
	private int handNumber;
	private int revision;

	public PokerGame(int smallBlind, int bigBlind, RandomGenerator random, GameListener listener) {
		this.smallBlind = smallBlind;
		this.bigBlind = bigBlind;
		this.random = random;
		this.listener = listener;
	}

	// --- Auskunft ---------------------------------------------------------------------------

	public Seat seat(int index) {
		return index < 0 || index >= SEATS ? null : seats[index];
	}

	public int findSeat(UUID id) {
		for (int i = 0; i < SEATS; i++) {
			if (seats[i] != null && seats[i].id.equals(id)) {
				return i;
			}
		}
		return -1;
	}

	public Phase phase() {
		return phase;
	}

	public boolean handRunning() {
		return phase.betting();
	}

	public int button() {
		return button;
	}

	public int actor() {
		return actor;
	}

	public int timer() {
		return timer;
	}

	public int smallBlind() {
		return smallBlind;
	}

	public int bigBlind() {
		return bigBlind;
	}

	/** Ändert sich bei jeder sichtbaren Änderung des Spielstands. */
	public int revision() {
		return revision;
	}

	public boolean cardsOpen() {
		return cardsOpen;
	}

	public int[] community() {
		return Arrays.copyOf(community, communityCount);
	}

	public int pot() {
		int pot = 0;
		for (Seat seat : seats) {
			if (seat != null) {
				pot += seat.committed;
			}
		}
		return pot;
	}

	public int humans() {
		return (int) Arrays.stream(seats).filter(s -> s != null && !s.bot && !s.left).count();
	}

	public int bots() {
		return (int) Arrays.stream(seats).filter(s -> s != null && s.bot && !s.left).count();
	}

	public int toCall(int index) {
		Seat seat = seats[index];
		return Math.min(seat.chips, Math.max(0, target(index) - seat.bet));
	}

	public int maxRaiseTo(int index) {
		return seats[index].bet + seats[index].chips;
	}

	public int minRaiseTo(int index) {
		return Math.min(maxRaiseTo(index), currentBet + minRaise);
	}

	public boolean canRaise(int index) {
		Seat seat = seats[index];
		if (index != actor || !othersCanAct(index) || maxRaiseTo(index) <= currentBet) {
			return false;
		}
		// Ein zu kleines All-in eröffnet die Setzrunde für Spieler, die schon dran waren, nicht neu.
		return !seat.acted || currentBet - seat.actedLevel >= minRaise;
	}

	/** Beste Handkategorie eines Platzes mit den bisher offenen Karten, sonst -1. */
	public int currentCategory(int index) {
		Seat seat = seats[index];
		if (seat == null || !seat.contesting() || communityCount < 3) {
			return -1;
		}
		return HandEvaluator.category(evaluate(seat));
	}

	// --- Tischverwaltung --------------------------------------------------------------------

	public boolean setBlinds(int small, int big) {
		if (phase != Phase.WAITING) {
			return false;
		}
		smallBlind = small;
		bigBlind = big;
		revision++;
		return true;
	}

	public int join(UUID id, String name, boolean bot, int chips) {
		if (findSeat(id) >= 0 || chips <= 0) {
			return -1;
		}
		List<Integer> free = new ArrayList<>();
		for (int i = 0; i < SEATS; i++) {
			if (seats[i] == null) {
				free.add(i);
			}
		}
		if (free.isEmpty()) {
			return -1;
		}
		int index = free.get(random.nextInt(free.size()));
		seats[index] = new Seat(id, name, bot, chips);
		listener.joined(seats[index]);
		revision++;
		return index;
	}

	/** Nachkaufen ist nur ohne Chips und außerhalb einer Hand möglich. */
	public boolean canRebuy(int index) {
		Seat seat = seat(index);
		return seat != null && !seat.left && seat.chips == 0 && !(phase.betting() && seat.inHand);
	}

	public boolean rebuy(int index, int chips) {
		if (!canRebuy(index) || chips <= 0) {
			return false;
		}
		seats[index].chips = chips;
		revision++;
		return true;
	}

	/** Steht auf. In einer Hand passt der Spieler; wer all-in ist oder nicht mehr handeln muss, spielt den Pot noch zu Ende. */
	public void leave(int index) {
		Seat seat = seat(index);
		if (seat == null || seat.left) {
			return;
		}
		listener.leftTable(seat);
		revision++;
		if (!phase.betting() || !seat.inHand) {
			seats[index] = null;
			payOut(seat);
			return;
		}
		seat.left = true;
		if (seat.folded || seat.allIn || runout) {
			payOut(seat);
			return;
		}
		seat.folded = true;
		seat.lastAction = SeatAction.FOLD;
		payOut(seat);
		if (contenders() == 1 || index == actor || (actor >= 0 && !needsAction(actor))) {
			proceed(index == actor ? index : actor - 1);
		}
	}

	private void payOut(Seat seat) {
		int amount = seat.chips;
		seat.chips = 0;
		if (amount > 0) {
			listener.cashOut(seat, amount);
		}
	}

	// --- Spielablauf ------------------------------------------------------------------------

	public void tick() {
		switch (phase) {
			case WAITING -> {
				if (eligible() < 2) {
					timer = START_TICKS;
				} else if (--timer <= 0) {
					startHand();
				}
			}
			case SHOWDOWN -> {
				if (--timer <= 0) {
					cleanUp();
				}
			}
			default -> tickHand();
		}
	}

	private void tickHand() {
		timer--;
		if (runout) {
			if (timer <= 0) {
				nextStreet();
			}
			return;
		}
		Seat seat = seats[actor];
		if (seat.bot) {
			if (--botDelay <= 0) {
				BotBrain.act(this, actor, random);
			}
		} else if (timer <= 0) {
			int index = actor;
			seat.timeouts++;
			boolean kick = seat.timeouts >= MAX_TIMEOUTS;
			perform(index, toCall(index) == 0 ? SeatAction.CHECK : SeatAction.FOLD, 0);
			if (kick) {
				leave(index);
			}
		}
	}

	void startHand() {
		List<Integer> players = new ArrayList<>();
		for (int i = 0; i < SEATS; i++) {
			if (seats[i] != null && seats[i].chips > 0) {
				players.add(i);
			}
		}
		if (players.size() < 2) {
			return;
		}
		handNumber++;
		revision++;
		communityCount = 0;
		runout = false;
		cardsOpen = false;
		shuffle();
		for (Seat seat : seats) {
			if (seat != null) {
				resetForHand(seat);
				seat.inHand = seat.chips > 0;
			}
		}
		button = nextInHand(button);
		int small = players.size() == 2 ? button : nextInHand(button);
		int big = nextInHand(small);
		for (int round = 0; round < 2; round++) {
			int index = button;
			for (int i = 0; i < players.size(); i++) {
				index = nextInHand(index);
				seats[index].hole[round] = draw();
			}
		}
		phase = Phase.PREFLOP;
		listener.handStarted(handNumber);
		post(small, smallBlind, SeatAction.SMALL_BLIND);
		post(big, bigBlind, SeatAction.BIG_BLIND);
		currentBet = bigBlind;
		minRaise = bigBlind;
		proceed(big);
	}

	private void post(int index, int amount, SeatAction action) {
		Seat seat = seats[index];
		int paid = pay(seat, amount);
		seat.lastAction = action;
		listener.acted(seat, action, paid);
	}

	/**
	 * Spielzug eines Clients. Ungültige Züge werden abgelehnt, ohne etwas zu ändern.
	 *
	 * @param raiseTo Gesamteinsatz in dieser Runde, nur bei {@link SeatAction#RAISE}
	 */
	public boolean act(int index, SeatAction action, int raiseTo) {
		if (!phase.betting() || runout || index < 0 || index != actor) {
			return false;
		}
		seats[index].timeouts = 0;
		return perform(index, action, raiseTo);
	}

	private boolean perform(int index, SeatAction action, int raiseTo) {
		Seat seat = seats[index];
		int toCall = toCall(index);
		SeatAction shown;
		int amount;
		switch (action) {
			case FOLD -> {
				seat.folded = true;
				shown = SeatAction.FOLD;
				amount = 0;
			}
			case CHECK -> {
				if (toCall > 0) {
					return false;
				}
				shown = SeatAction.CHECK;
				amount = 0;
			}
			case CALL -> {
				if (toCall == 0) {
					return false;
				}
				amount = pay(seat, toCall);
				shown = seat.allIn ? SeatAction.ALL_IN : SeatAction.CALL;
			}
			case RAISE -> {
				if (!canRaise(index) || raiseTo < minRaiseTo(index) || raiseTo > maxRaiseTo(index)) {
					return false;
				}
				boolean opening = currentBet == 0;
				int increase = raiseTo - currentBet;
				pay(seat, raiseTo - seat.bet);
				minRaise = Math.max(minRaise, increase);
				currentBet = raiseTo;
				amount = raiseTo;
				shown = seat.allIn ? SeatAction.ALL_IN : opening ? SeatAction.BET : SeatAction.RAISE;
			}
			default -> {
				return false;
			}
		}
		seat.acted = true;
		seat.actedLevel = currentBet;
		seat.lastAction = shown;
		revision++;
		listener.acted(seat, shown, amount);
		proceed(index);
		return true;
	}

	private int pay(Seat seat, int amount) {
		int paid = Math.min(seat.chips, amount);
		seat.chips -= paid;
		seat.bet += paid;
		seat.committed += paid;
		seat.allIn = seat.chips == 0;
		return paid;
	}

	/** Sucht nach {@code from} den nächsten Spieler, der handeln muss, oder beendet die Runde. */
	private void proceed(int from) {
		revision++;
		if (contenders() == 1) {
			returnUncalledBet();
			settle(false);
			return;
		}
		for (int step = 1; step <= SEATS; step++) {
			int index = Math.floorMod(from + step, SEATS);
			if (needsAction(index)) {
				actor = index;
				timer = ACTION_TICKS;
				botDelay = 20 + random.nextInt(30);
				return;
			}
		}
		endStreet();
	}

	private boolean needsAction(int index) {
		Seat seat = seats[index];
		if (seat == null || !seat.contesting() || seat.allIn) {
			return false;
		}
		return seat.bet < target(index) || !seat.acted && othersCanAct(index);
	}

	private boolean othersCanAct(int index) {
		for (int i = 0; i < SEATS; i++) {
			if (i != index && seats[i] != null && seats[i].contesting() && !seats[i].allIn) {
				return true;
			}
		}
		return false;
	}

	/** Einsatz, den der Platz erreichen muss. Gegen lauter All-ins zählt nur, was wirklich gesetzt wurde. */
	private int target(int index) {
		if (othersCanAct(index)) {
			return currentBet;
		}
		int highest = 0;
		for (int i = 0; i < SEATS; i++) {
			if (i != index && seats[i] != null) {
				highest = Math.max(highest, seats[i].bet);
			}
		}
		return highest;
	}

	private void endStreet() {
		returnUncalledBet();
		int canStillAct = 0;
		for (Seat seat : seats) {
			if (seat != null) {
				seat.bet = 0;
				seat.acted = false;
				seat.actedLevel = 0;
				if (seat.contesting() && !seat.allIn) {
					canStillAct++;
				}
			}
		}
		currentBet = 0;
		minRaise = bigBlind;
		actor = -1;
		if (phase == Phase.RIVER) {
			settle(true);
		} else if (canStillAct <= 1) {
			runout = true;
			cardsOpen = true;
			timer = RUNOUT_TICKS;
		} else {
			nextStreet();
		}
	}

	private void nextStreet() {
		revision++;
		if (phase == Phase.RIVER) {
			settle(true);
			return;
		}
		phase = Phase.values()[phase.ordinal() + 1];
		draw(); // Burn Card
		int cards = phase == Phase.FLOP ? 3 : 1;
		for (int i = 0; i < cards; i++) {
			community[communityCount++] = draw();
		}
		for (Seat seat : seats) {
			if (seat != null && seat.contesting() && !seat.allIn) {
				seat.lastAction = SeatAction.NONE;
			}
		}
		listener.streetDealt(phase);
		if (runout) {
			timer = RUNOUT_TICKS;
		} else {
			proceed(button);
		}
	}

	private void returnUncalledBet() {
		Seat top = null;
		int second = 0;
		for (Seat seat : seats) {
			if (seat == null) {
				continue;
			}
			if (top == null || seat.bet > top.bet) {
				second = top == null ? 0 : top.bet;
				top = seat;
			} else {
				second = Math.max(second, seat.bet);
			}
		}
		if (top == null || top.folded || top.bet <= second) {
			return;
		}
		int excess = top.bet - second;
		top.bet -= excess;
		top.committed -= excess;
		top.chips += excess;
		if (!top.left) {
			top.allIn = false;
		}
	}

	private void settle(boolean showdown) {
		int[] scores = new int[SEATS];
		for (int i = 0; i < SEATS; i++) {
			Seat seat = seats[i];
			if (seat != null && seat.contesting() && showdown) {
				scores[i] = evaluate(seat);
				seat.category = HandEvaluator.category(scores[i]);
			}
		}

		int paidLevel = 0;
		int remaining = pot();
		while (remaining > 0) {
			// Nächste Einsatzstufe unter allen, die noch um den Pot spielen.
			int level = Integer.MAX_VALUE;
			int highest = 0;
			for (Seat seat : seats) {
				if (seat != null && seat.contesting()) {
					highest = Math.max(highest, seat.committed);
					if (seat.committed > paidLevel) {
						level = Math.min(level, seat.committed);
					}
				}
			}
			int pot = 0;
			if (level >= highest) {
				pot = remaining; // Letzte Stufe, samt überzähliger Einsätze ausgestiegener Spieler.
			} else {
				for (Seat seat : seats) {
					if (seat != null) {
						pot += Math.max(0, Math.min(seat.committed, level) - paidLevel);
					}
				}
			}
			distribute(pot, Math.min(level, highest), scores);
			remaining -= pot;
			paidLevel = level;
		}

		for (int step = 1; step <= SEATS; step++) {
			Seat seat = seats[Math.floorMod(button + step, SEATS)];
			if (seat != null && seat.won > 0) {
				listener.won(seat, seat.won, seat.category);
			}
		}
		for (Seat seat : seats) {
			if (seat != null) {
				seat.bet = 0;
				seat.committed = 0;
				if (seat.left) {
					payOut(seat);
				}
			}
		}
		phase = Phase.SHOWDOWN;
		cardsOpen = showdown;
		runout = false;
		actor = -1;
		currentBet = 0;
		timer = showdown ? SHOWDOWN_TICKS : FOLD_WIN_TICKS;
		revision++;
	}

	private void distribute(int pot, int level, int[] scores) {
		int best = -1;
		List<Seat> winners = new ArrayList<>();
		for (int step = 1; step <= SEATS; step++) {
			int index = Math.floorMod(button + step, SEATS);
			Seat seat = seats[index];
			if (seat == null || !seat.contesting() || seat.committed < level) {
				continue;
			}
			if (scores[index] > best) {
				best = scores[index];
				winners.clear();
			}
			if (scores[index] == best) {
				winners.add(seat);
			}
		}
		int share = pot / winners.size();
		int odd = pot % winners.size();
		for (Seat seat : winners) {
			// Unteilbare Chips gehen an die ersten Gewinner links vom Dealer.
			int amount = share + (odd-- > 0 ? 1 : 0);
			seat.chips += amount;
			seat.won += amount;
		}
	}

	private void cleanUp() {
		for (int i = 0; i < SEATS; i++) {
			Seat seat = seats[i];
			if (seat != null) {
				resetForHand(seat);
				if (seat.left) {
					seats[i] = null;
				} else if (seat.bot && seat.chips == 0) {
					seat.chips = bigBlind * 100;
				}
			}
		}
		communityCount = 0;
		cardsOpen = false;
		phase = Phase.WAITING;
		timer = START_TICKS;
		revision++;
	}

	private static void resetForHand(Seat seat) {
		seat.inHand = false;
		seat.folded = false;
		seat.allIn = false;
		seat.bet = 0;
		seat.committed = 0;
		seat.acted = false;
		seat.actedLevel = 0;
		seat.lastAction = SeatAction.NONE;
		seat.won = 0;
		seat.category = -1;
		Arrays.fill(seat.hole, Cards.NONE);
	}

	private int evaluate(Seat seat) {
		int[] cards = Arrays.copyOf(community, communityCount + 2);
		cards[communityCount] = seat.hole[0];
		cards[communityCount + 1] = seat.hole[1];
		return HandEvaluator.evaluate(cards, cards.length);
	}

	int contenders() {
		return (int) Arrays.stream(seats).filter(s -> s != null && s.contesting()).count();
	}

	private int eligible() {
		return (int) Arrays.stream(seats).filter(s -> s != null && !s.left && s.chips > 0).count();
	}

	private int nextInHand(int from) {
		for (int step = 1; step <= SEATS; step++) {
			int index = Math.floorMod(from + step, SEATS);
			if (seats[index] != null && seats[index].inHand) {
				return index;
			}
		}
		throw new IllegalStateException("Niemand spielt mit");
	}

	private void shuffle() {
		for (int i = 0; i < deck.length; i++) {
			deck[i] = i;
		}
		for (int i = deck.length - 1; i > 0; i--) {
			int other = random.nextInt(i + 1);
			int card = deck[i];
			deck[i] = deck[other];
			deck[other] = card;
		}
		deckPosition = 0;
	}

	private int draw() {
		return deck[deckPosition++];
	}

	/** Nur für Tests: legt die Reihenfolge der nächsten Karten fest. */
	void rigHole(int index, int first, int second) {
		seats[index].hole[0] = first;
		seats[index].hole[1] = second;
	}

	/** Nur für Tests: legt die fünf Gemeinschaftskarten fest (nach dem Austeilen aufrufen). */
	void rigBoard(int... cards) {
		int[] positions = {deckPosition + 1, deckPosition + 2, deckPosition + 3, deckPosition + 5, deckPosition + 7};
		for (int i = 0; i < 5; i++) {
			deck[positions[i]] = cards[i];
		}
	}
}
