package de.brinkgame.poker.client;

import de.brinkgame.poker.BrinkPoker;
import de.brinkgame.poker.PokerTableBlockEntity;
import de.brinkgame.poker.SeatView;
import de.brinkgame.poker.TableAction;
import de.brinkgame.poker.TableActionPayload;
import de.brinkgame.poker.TableStatePayload;
import de.brinkgame.poker.engine.Cards;
import de.brinkgame.poker.engine.Phase;
import de.brinkgame.poker.engine.PokerGame;
import de.brinkgame.poker.engine.SeatAction;
import java.util.List;
import java.util.Locale;
import net.fabricmc.fabric.api.client.networking.v1.ClientPlayNetworking;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.components.PlayerFaceRenderer;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.multiplayer.PlayerInfo;
import net.minecraft.client.renderer.RenderPipelines;
import net.minecraft.core.BlockPos;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.ResourceLocation;

/** Der Pokertisch. Ausgelegt ab 320 x 240 GUI-Pixeln, der kleinsten Größe, die Minecraft vergibt. */
public final class PokerScreen extends Screen {
	private static final ResourceLocation CARDS = BrinkPoker.id("textures/gui/cards.png");
	private static final ResourceLocation SMALL_CARDS = BrinkPoker.id("textures/gui/cards_small.png");
	private static final int CARD_W = 24;
	private static final int CARD_H = 34;
	private static final int SMALL_W = 14;
	private static final int SMALL_H = 20;
	private static final int BOX_W = 92;
	private static final int BOX_H = 26;

	private static final int WHITE = 0xFFFFFFFF;
	private static final int GRAY = 0xFFA8B0AC;
	private static final int GOLD = 0xFFFFD24A;
	private static final int GREEN = 0xFF7CF08A;

	private TableStatePayload state;
	private int timer;

	private int left;
	private int right;
	private int top;
	private int bottom;

	private BetSlider slider;
	private Button sit;
	private Button standUp;
	private Button addBot;
	private Button removeBot;
	private Button rebuy;
	private Button fold;
	private Button call;
	private Button raise;
	private Button halfPot;
	private Button fullPot;
	private Button allIn;

	public PokerScreen(TableStatePayload state) {
		super(Component.translatable("block.brinkpoker.poker_table"));
		this.state = state;
		this.timer = state.timer();
	}

	boolean shows(BlockPos pos) {
		return state.pos().equals(pos);
	}

	/** Ob gerade ein Gewinner angezeigt wird. */
	public boolean showsResult() {
		return state.phase() == Phase.SHOWDOWN;
	}

	void update(TableStatePayload next) {
		boolean newTurn = next.myTurn() && (!state.myTurn() || next.minRaise() != state.minRaise() || next.phase() != state.phase());
		state = next;
		timer = next.timer();
		refresh(newTurn);
	}

	@Override
	protected void init() {
		int w = Math.min(width - 4, 480);
		int h = Math.min(height - 4, 280);
		left = (width - w) / 2;
		right = left + w;
		top = (height - h) / 2;
		bottom = top + h;
		int center = width / 2;

		standUp = add("stand_up", right - 62, top + 1, 60, 14, () -> send(TableAction.STAND_UP, 0));
		removeBot = add("remove_bot", right - 104, top + 1, 40, 14, () -> send(TableAction.REMOVE_BOT, 0));
		addBot = add("add_bot", right - 146, top + 1, 40, 14, () -> send(TableAction.ADD_BOT, 0));

		sit = add("sit", center - 60, bottom - 32, 120, 20, () -> send(TableAction.SIT, 0));
		rebuy = add("rebuy", center - 60, bottom - 32, 120, 20, () -> send(TableAction.REBUY, 0));

		int row1 = bottom - 42;
		int row2 = bottom - 22;
		slider = addRenderableWidget(new BetSlider(center - 150, row1, 146, 18));
		halfPot = add("half_pot", center, row1, 48, 18, () -> slider.setAmount(potRaise(0.5)));
		fullPot = add("pot", center + 50, row1, 48, 18, () -> slider.setAmount(potRaise(1)));
		allIn = add("all_in", center + 100, row1, 50, 18, () -> slider.setAmount(state.maxRaise()));
		fold = add("fold", center - 150, row2, 96, 20, () -> send(TableAction.FOLD, 0));
		call = add("check", center - 50, row2, 98, 20, () -> send(state.toCall() == 0 ? TableAction.CHECK : TableAction.CALL, 0));
		raise = add("raise", center + 52, row2, 98, 20, () -> send(TableAction.RAISE, slider.amount()));
		refresh(true);
	}

	private Button add(String key, int x, int y, int w, int h, Runnable action) {
		return addRenderableWidget(Button.builder(Component.translatable("brinkpoker.button." + key), b -> action.run())
				.bounds(x, y, w, h).build());
	}

	private int potRaise(double factor) {
		int currentBet = mySeat().bet() + state.toCall();
		return currentBet + (int) Math.round((state.pot() + state.toCall()) * factor);
	}

	private SeatView mySeat() {
		return state.seats().get(state.me());
	}

	private void refresh(boolean resetSlider) {
		boolean seated = state.me() >= 0;
		boolean turn = state.myTurn();
		long taken = state.seats().stream().filter(s -> s != null).count();
		sit.visible = !seated;
		sit.active = taken < PokerGame.SEATS;
		rebuy.visible = state.canRebuy();
		standUp.visible = seated;
		addBot.visible = seated;
		addBot.active = taken < PokerGame.SEATS;
		removeBot.visible = seated;
		removeBot.active = state.seats().stream().anyMatch(s -> s != null && s.bot());

		fold.visible = turn;
		call.visible = turn;
		raise.visible = turn && state.canRaise();
		boolean choice = raise.visible && state.maxRaise() > state.minRaise();
		slider.visible = raise.visible;
		slider.active = choice;
		halfPot.visible = choice;
		fullPot.visible = choice;
		allIn.visible = choice;
		if (turn) {
			call.setMessage(state.toCall() == 0 ? Component.translatable("brinkpoker.button.check")
					: Component.translatable("brinkpoker.button.call", state.toCall()));
			boolean opening = mySeat().bet() + state.toCall() == 0;
			raise.setMessage(Component.translatable(opening ? "brinkpoker.button.bet" : "brinkpoker.button.raise"));
			if (resetSlider) {
				slider.setRange(state.minRaise(), state.maxRaise(), state.smallBlind());
			}
		}
	}

	private void send(TableAction action, int amount) {
		ClientPlayNetworking.send(new TableActionPayload(state.pos(), action, amount));
	}

	@Override
	public void tick() {
		timer = Math.max(0, timer - 1);
		if (minecraft.level == null || !(minecraft.level.getBlockEntity(state.pos()) instanceof PokerTableBlockEntity)
				|| minecraft.player.distanceToSqr(state.pos().getCenter()) > 64) {
			onClose();
		}
	}

	@Override
	public void removed() {
		if (minecraft.getConnection() != null) {
			send(TableAction.CLOSE, 0);
		}
	}

	@Override
	public boolean isPauseScreen() {
		return false;
	}

	// --- Zeichnen ---------------------------------------------------------------------------

	@Override
	public void renderBackground(GuiGraphics graphics, int mouseX, int mouseY, float partialTick) {
		renderTransparentBackground(graphics);
		graphics.fill(left, top, right, bottom, 0xF0151A18);
		outline(graphics, left, top, right - left, bottom - top, 0xFF000000);
		int x0 = left + 20;
		int y0 = top + 28;
		int x1 = right - 20;
		int y1 = bottom - 58;
		oval(graphics, x0 + 2, y0 + 4, x1 + 2, y1 + 4, 0x70000000);
		// Lederpolster, zur Mitte heller, dann Goldkante, Holzbahn, Goldkante und Filz mit Lichtkegel.
		int[] rail = {0xFF1E100E, 0xFF33201C, 0xFF4A2A25, 0xFF63392F, 0xFF744338, 0xFF63392F, 0xFF4A2A25, 0xFF2B1714};
		int inset = 0;
		for (int color : rail) {
			ovalInset(graphics, x0, y0, x1, y1, inset++, color);
		}
		ovalInset(graphics, x0, y0, x1, y1, inset, 0xFFD6A84A);
		ovalInset(graphics, x0, y0, x1, y1, inset + 1, 0xFF6E4322);
		ovalInset(graphics, x0, y0, x1, y1, inset + 3, 0xFF85532C);
		ovalInset(graphics, x0, y0, x1, y1, inset + 6, 0xFFB98C38);
		for (int i = 0; i < 9; i++) {
			ovalInset(graphics, x0, y0, x1, y1, inset + 7 + i * 5, 0xFF000000 | 20 + i * 2 << 16 | 88 + i * 6 << 8 | 54 + i * 4);
		}
	}

	private static void ovalInset(GuiGraphics graphics, int x0, int y0, int x1, int y1, int inset, int color) {
		oval(graphics, x0 + inset, y0 + inset, x1 - inset, y1 - inset, color);
	}

	/** Rechteck, dessen linke und rechte Seite Halbkreise sind. */
	private static void oval(GuiGraphics graphics, int x0, int y0, int x1, int y1, int color) {
		double radius = (y1 - y0) / 2.0;
		int previous = -1;
		int start = y0;
		for (int y = y0; y <= y1; y++) {
			double dy = y + 0.5 - (y0 + radius);
			int cut = y == y1 ? -1 : (int) Math.round(radius - Math.sqrt(Math.max(0, radius * radius - dy * dy)));
			if (cut != previous) {
				if (previous >= 0) {
					graphics.fill(x0 + previous, start, x1 - previous, y, color);
				}
				previous = cut;
				start = y;
			}
		}
	}

	private static void outline(GuiGraphics graphics, int x, int y, int w, int h, int color) {
		graphics.fill(x, y, x + w, y + 1, color);
		graphics.fill(x, y + h - 1, x + w, y + h, color);
		graphics.fill(x, y + 1, x + 1, y + h - 1, color);
		graphics.fill(x + w - 1, y + 1, x + w, y + h - 1, color);
	}

	@Override
	public void render(GuiGraphics graphics, int mouseX, int mouseY, float partialTick) {
		graphics.drawString(font, Component.translatable("brinkpoker.blinds", state.smallBlind(), state.bigBlind()),
				left + 5, top + 4, WHITE);
		drawCenter(graphics);
		int first = Math.max(0, state.me());
		for (int slot = 0; slot < PokerGame.SEATS; slot++) {
			int index = (first + slot) % PokerGame.SEATS;
			drawSeat(graphics, slot, index, state.seats().get(index));
		}
		drawLog(graphics);
		super.render(graphics, mouseX, mouseY, partialTick);
	}

	private void drawCenter(GuiGraphics graphics) {
		int center = width / 2;
		int y = centerY();
		int x = center - (5 * CARD_W + 4 * 2) / 2;
		for (int i = 0; i < 5; i++) {
			int cardX = x + i * (CARD_W + 2);
			if (i < state.community().size()) {
				drawCard(graphics, state.community().get(i), cardX, y);
			} else {
				outline(graphics, cardX, y, CARD_W, CARD_H, 0x40FFFFFF);
			}
		}
		Component line = null;
		if (state.phase().betting()) {
			line = Component.translatable("brinkpoker.pot", state.pot());
		} else if (state.phase() == Phase.WAITING) {
			long ready = state.seats().stream().filter(s -> s != null && s.chips() > 0).count();
			line = Component.translatable(ready < 2 ? "brinkpoker.waiting" : "brinkpoker.starting");
		} else if (!state.log().isEmpty()) {
			line = state.log().getLast();
		}
		if (line != null) {
			graphics.drawCenteredString(font, line, center, y + CARD_H + 4, GOLD);
		}
	}

	private int centerY() {
		return top + 65 + Math.max(0, (bottom - top - 236) / 3);
	}

	private void drawSeat(GuiGraphics graphics, int slot, int index, SeatView seat) {
		int center = width / 2;
		int spread = Math.min(BOX_W + 40, (right - left - BOX_W) / 2 - 2);
		int sideY = centerY() - 2;
		int lowerY = bottom - 112;
		int x = switch (slot) {
			case 1, 3 -> center - spread - BOX_W / 2;
			case 5, 7 -> center + spread - BOX_W / 2;
			case 2 -> left + 2;
			case 6 -> right - 2 - BOX_W;
			default -> center - BOX_W / 2;
		};
		int y = switch (slot) {
			case 0 -> bottom - 72;
			case 1, 7 -> lowerY;
			case 2, 6 -> sideY;
			default -> top + 18;
		};
		if (seat == null) {
			graphics.fill(x, y, x + BOX_W, y + BOX_H, 0x50000000);
			graphics.drawCenteredString(font, Component.translatable("brinkpoker.empty"), x + BOX_W / 2, y + 9, 0x80FFFFFF);
			return;
		}

		boolean acting = index == state.actor();
		boolean winner = seat.won() > 0;
		boolean faded = seat.folded() || state.phase().betting() && !seat.inHand();
		boolean me = index == state.me();

		drawSeatCards(graphics, slot, seat, x, y, me);
		graphics.fill(x, y, x + BOX_W, y + BOX_H, 0xF0202624);
		outline(graphics, x, y, BOX_W, BOX_H, winner ? GREEN : acting ? GOLD : 0xFF4A5550);
		drawFace(graphics, seat, x + 4, y + 4);
		if (faded) {
			graphics.fill(x + 4, y + 4, x + 22, y + 22, 0x90000000);
		}
		String name = font.plainSubstrByWidth(seat.name(), BOX_W - 28);
		graphics.drawString(font, name, x + 25, y + 4, faded ? GRAY : WHITE);
		String chips = Integer.toString(seat.chips());
		graphics.drawString(font, chips, x + 25, y + 14, faded ? GRAY : GOLD);
		Component status = winner ? Component.literal("+" + seat.won())
				: seat.action() == SeatAction.NONE ? null
				: Component.translatable("brinkpoker.action." + seat.action().name().toLowerCase(Locale.ROOT));
		if (status != null && 25 + font.width(chips) + 3 + font.width(status) + 4 <= BOX_W) {
			graphics.drawString(font, status, x + BOX_W - 4 - font.width(status), y + 14, winner ? GREEN : GRAY);
		}
		if (acting) {
			int length = (BOX_W - 2) * Math.min(timer, PokerGame.ACTION_TICKS) / PokerGame.ACTION_TICKS;
			graphics.fill(x + 1, y + BOX_H - 2, x + 1 + length, y + BOX_H - 1, timer < 200 ? 0xFFE8503A : GOLD);
		}
		if (index == state.button()) {
			graphics.fill(x - 3, y - 3, x + 8, y + 9, 0xFF000000);
			graphics.fill(x - 2, y - 2, x + 7, y + 8, WHITE);
			graphics.drawString(font, "D", x, y - 1, 0xFF202020, false);
		}
		if (seat.bet() > 0) {
			drawBet(graphics, slot, seat.bet(), x, y);
		}
	}

	private void drawSeatCards(GuiGraphics graphics, int slot, SeatView seat, int x, int y, boolean me) {
		if (seat.card1() == Cards.NONE) {
			return;
		}
		if (me) {
			drawCard(graphics, seat.card1(), width / 2 - CARD_W - 1, y - CARD_H - 2);
			drawCard(graphics, seat.card2(), width / 2 + 1, y - CARD_H - 2);
			if (seat.folded()) {
				graphics.fill(width / 2 - CARD_W - 1, y - CARD_H - 2, width / 2 + 1 + CARD_W, y - 2, 0x90000000);
			}
			if (state.category() >= 0) {
				graphics.drawString(font, Component.translatable("brinkpoker.hand." + state.category()),
						x + BOX_W + 6, y + 9, GREEN);
			}
			return;
		}
		int cardX = x + BOX_W - 2 * SMALL_W - 4;
		int cardY = slot == 0 || slot == 1 || slot == 7 ? y - SMALL_H + 1 : y + BOX_H - 1;
		drawSmallCard(graphics, seat.card1(), cardX, cardY);
		drawSmallCard(graphics, seat.card2(), cardX + SMALL_W + 1, cardY);
	}

	private void drawBet(GuiGraphics graphics, int slot, int bet, int x, int y) {
		int betX = x + 8;
		int betY = slot == 0 || slot == 1 || slot == 7 ? y - 12 : y + BOX_H + 4;
		if (slot == 0) {
			betX = x - 22;
		}
		graphics.fill(betX, betY + 1, betX + 7, betY + 7, 0xFF7A1F1F);
		graphics.fill(betX + 1, betY, betX + 6, betY + 6, 0xFFD23B3B);
		graphics.fill(betX + 2, betY + 2, betX + 5, betY + 4, WHITE);
		graphics.drawString(font, Integer.toString(bet), betX + 10, betY, WHITE);
	}

	private void drawFace(GuiGraphics graphics, SeatView seat, int x, int y) {
		PlayerInfo info = minecraft.getConnection() == null ? null : minecraft.getConnection().getPlayerInfo(seat.id());
		if (info != null) {
			PlayerFaceRenderer.draw(graphics, info.getSkin(), x, y, 18);
		} else {
			String skin = seat.bot() ? seat.name().toLowerCase(Locale.ROOT) : "steve";
			PlayerFaceRenderer.draw(graphics, ResourceLocation.withDefaultNamespace("textures/entity/player/wide/" + skin + ".png"),
					x, y, 18, true, false, WHITE);
		}
	}

	/** Verlauf links unten, wo auf schmalen Bildschirmen noch Platz bleibt. */
	private void drawLog(GuiGraphics graphics) {
		int x = left + 5;
		int y = bottom - 82;
		int w = width / 2 - BOX_W / 2 - 8 - x;
		List<Component> log = state.log();
		int lines = Math.min(3, log.size());
		if (lines > 0) {
			graphics.fill(x - 3, y - 2, x + w, y + 30, 0xB0151A18);
		}
		graphics.enableScissor(x, y, x + w, y + 30);
		for (int i = 0; i < lines; i++) {
			graphics.drawString(font, log.get(log.size() - lines + i), x, y + i * 10, GRAY);
		}
		graphics.disableScissor();
	}

	private static void drawCard(GuiGraphics graphics, int card, int x, int y) {
		blit(graphics, CARDS, card, x, y, CARD_W, CARD_H);
	}

	private static void drawSmallCard(GuiGraphics graphics, int card, int x, int y) {
		blit(graphics, SMALL_CARDS, card, x, y, SMALL_W, SMALL_H);
	}

	/** Beide Bögen haben 13 Spalten (Ränge) und 5 Zeilen (vier Farben, dann die Rückseite). */
	private static void blit(GuiGraphics graphics, ResourceLocation sheet, int card, int x, int y, int w, int h) {
		int column = card < 0 ? 0 : Cards.rank(card);
		int row = card < 0 ? 4 : Cards.suit(card);
		graphics.blit(RenderPipelines.GUI_TEXTURED, sheet, x, y, column * w, row * h, w, h, 13 * w, 5 * h);
	}
}
