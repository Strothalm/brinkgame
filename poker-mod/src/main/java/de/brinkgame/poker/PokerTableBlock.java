package de.brinkgame.poker;

import com.mojang.serialization.MapCodec;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.network.chat.Component;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.util.RandomSource;
import net.minecraft.world.InteractionResult;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.context.BlockPlaceContext;
import net.minecraft.world.level.BlockGetter;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.LevelReader;
import net.minecraft.world.level.ScheduledTickAccess;
import net.minecraft.world.level.block.BaseEntityBlock;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.block.entity.BlockEntityTicker;
import net.minecraft.world.level.block.entity.BlockEntityType;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.StateDefinition;
import net.minecraft.world.level.block.state.properties.BlockStateProperties;
import net.minecraft.world.level.block.state.properties.EnumProperty;
import net.minecraft.world.level.block.state.properties.IntegerProperty;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.shapes.CollisionContext;
import net.minecraft.world.phys.shapes.VoxelShape;

/**
 * Der Tisch belegt 3 x 2 Blöcke. {@link #FACING} ist die Blickrichtung beim Aufstellen, {@link #PART} zählt
 * vorn von links nach rechts (0-2), dann hinten (3-5). Den Spielstand hält nur {@link #MAIN_PART}.
 */
public final class PokerTableBlock extends BaseEntityBlock {
	public static final EnumProperty<Direction> FACING = BlockStateProperties.HORIZONTAL_FACING;
	public static final IntegerProperty PART = IntegerProperty.create("part", 0, 5);
	public static final int MAIN_PART = 1;

	private static final MapCodec<PokerTableBlock> CODEC = simpleCodec(PokerTableBlock::new);
	private static final VoxelShape SHAPE = Block.box(0, 9, 0, 16, 15, 16);

	public PokerTableBlock(Properties properties) {
		super(properties);
		registerDefaultState(defaultBlockState().setValue(FACING, Direction.NORTH).setValue(PART, MAIN_PART));
	}

	@Override
	protected MapCodec<PokerTableBlock> codec() {
		return CODEC;
	}

	@Override
	protected void createBlockStateDefinition(StateDefinition.Builder<Block, BlockState> builder) {
		builder.add(FACING, PART);
	}

	@Override
	protected VoxelShape getShape(BlockState state, BlockGetter level, BlockPos pos, CollisionContext context) {
		return SHAPE;
	}

	private static BlockPos partPos(BlockPos mainPos, Direction facing, int part) {
		return mainPos.relative(facing.getClockWise(), part % 3 - 1).relative(facing, part / 3);
	}

	private static BlockPos mainPos(BlockPos pos, BlockState state) {
		Direction facing = state.getValue(FACING);
		int part = state.getValue(PART);
		return pos.relative(facing.getClockWise(), 1 - part % 3).relative(facing, -(part / 3));
	}

	@Override
	public BlockState getStateForPlacement(BlockPlaceContext context) {
		Direction facing = context.getHorizontalDirection();
		Level level = context.getLevel();
		for (int part = 0; part < 6; part++) {
			BlockPos pos = partPos(context.getClickedPos(), facing, part);
			if (!level.getBlockState(pos).canBeReplaced(context) || !level.getWorldBorder().isWithinBounds(pos)) {
				if (!level.isClientSide() && context.getPlayer() instanceof ServerPlayer player) {
					player.displayClientMessage(Component.translatable("brinkpoker.no_space"), true);
				}
				return null;
			}
		}
		return defaultBlockState().setValue(FACING, facing);
	}

	@Override
	public void setPlacedBy(Level level, BlockPos pos, BlockState state, LivingEntity placer, ItemStack stack) {
		super.setPlacedBy(level, pos, state, placer, stack);
		if (!level.isClientSide()) {
			placeOtherParts(level, pos, state);
		}
	}

	public static void placeOtherParts(Level level, BlockPos mainPos, BlockState state) {
		// Erst ohne Formprüfung setzen: Solange Teile fehlen, würden sich die anderen wieder abbauen.
		for (int part = 0; part < 6; part++) {
			if (part != MAIN_PART) {
				level.setBlock(partPos(mainPos, state.getValue(FACING), part), state.setValue(PART, part),
						Block.UPDATE_CLIENTS | Block.UPDATE_KNOWN_SHAPE);
			}
		}
	}

	/** Fehlt ein benachbartes Teil, verschwindet auch dieses; so räumt sich der ganze Tisch ab. */
	@Override
	protected BlockState updateShape(BlockState state, LevelReader level, ScheduledTickAccess ticks, BlockPos pos,
			Direction direction, BlockPos neighborPos, BlockState neighbor, RandomSource random) {
		if (direction.getAxis().isHorizontal()) {
			BlockPos main = mainPos(pos, state);
			for (int part = 0; part < 6; part++) {
				if (partPos(main, state.getValue(FACING), part).equals(neighborPos) && neighbor != state.setValue(PART, part)) {
					return Blocks.AIR.defaultBlockState();
				}
			}
		}
		return super.updateShape(state, level, ticks, pos, direction, neighborPos, neighbor, random);
	}

	@Override
	public BlockState playerWillDestroy(Level level, BlockPos pos, BlockState state, Player player) {
		BlockPos main = mainPos(pos, state);
		if (!level.isClientSide() && player.preventsBlockDrops() && level.getBlockState(main).is(this)) {
			// Im Kreativmodus soll kein Gegenstand fallen.
			level.setBlock(main, Blocks.AIR.defaultBlockState(), Block.UPDATE_ALL | Block.UPDATE_SUPPRESS_DROPS);
		}
		return super.playerWillDestroy(level, pos, state, player);
	}

	@Override
	public BlockEntity newBlockEntity(BlockPos pos, BlockState state) {
		return state.getValue(PART) == MAIN_PART ? new PokerTableBlockEntity(pos, state) : null;
	}

	@Override
	public <T extends BlockEntity> BlockEntityTicker<T> getTicker(Level level, BlockState state, BlockEntityType<T> type) {
		return level.isClientSide() ? null
				: createTickerHelper(type, BrinkPoker.TABLE_ENTITY, (l, p, s, table) -> table.serverTick());
	}

	@Override
	protected InteractionResult useWithoutItem(BlockState state, Level level, BlockPos pos, Player player, BlockHitResult hit) {
		if (player instanceof ServerPlayer serverPlayer
				&& level.getBlockEntity(mainPos(pos, state)) instanceof PokerTableBlockEntity table) {
			table.open(serverPlayer);
		}
		return InteractionResult.SUCCESS;
	}
}
