package de.brinkgame.poker.client;

import net.minecraft.client.gui.components.AbstractSliderButton;
import net.minecraft.network.chat.Component;

/** Regler für den Gesamteinsatz, in Schritten der kleinen Blind. */
final class BetSlider extends AbstractSliderButton {
	private int min;
	private int max;
	private int step = 1;
	private int amount;

	BetSlider(int x, int y, int width, int height) {
		super(x, y, width, height, Component.empty(), 0);
	}

	void setRange(int min, int max, int step) {
		this.min = min;
		this.max = max;
		this.step = step;
		setAmount(min);
	}

	void setAmount(int wanted) {
		amount = Math.clamp(wanted, min, max);
		value = max > min ? (double) (amount - min) / (max - min) : 1;
		updateMessage();
	}

	int amount() {
		return amount;
	}

	@Override
	protected void applyValue() {
		if (value >= 1) {
			amount = max;
		} else {
			int raw = min + (int) Math.round(value * (max - min));
			amount = Math.clamp((long) Math.round((double) raw / step) * step, min, max);
		}
	}

	@Override
	protected void updateMessage() {
		setMessage(Component.translatable("brinkpoker.bet_amount", amount));
	}
}
