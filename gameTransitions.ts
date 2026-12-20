import { GameState } from './types';
import { RestaurantConfig } from './restaurants';

// Stock, payment, and the old pot move together in a single change.
export function equipCookware(state: GameState, restaurant: RestaurantConfig, stoveId: number, cookwareId: string): { state: GameState; error?: string } {
  const stove = state.stoves.find(item => item.id === stoveId);
  const pot = restaurant.cookwareTypes.find(item => item.id === cookwareId);
  if (state.isPaused || state.gameStatus !== 'playing') return { state, error: '请先继续营业' };
  if (!stove?.isInstalled || stove.isCooking || stove.isDone || !pot) return { state, error: '请先建好灶台，并处理灶台上的菜品' };
  if (stove.cookwareId === cookwareId) return { state };
  const stock = state.cookwareInventory[cookwareId] || 0;
  const price = stock > 0 ? 0 : pot.price;
  if (state.money < price) return { state, error: '余额不足!' };
  const inventory = { ...state.cookwareInventory, [cookwareId]: Math.max(0, stock - 1) };
  if (stove.cookwareId) inventory[stove.cookwareId] = (inventory[stove.cookwareId] || 0) + 1;
  return { state: { ...state, money: state.money - price, cookwareInventory: inventory,
    stoves: state.stoves.map(item => item.id === stoveId ? { ...item, cookwareId } : item),
  } };
}

export function clearStationDish(state: GameState, stoveId: number): GameState {
  const stove = state.stoves.find(item => item.id === stoveId);
  if (state.isPaused || !stove || (!stove.isCooking && !stove.isDone)) return state;
  return { ...state,
    activeOrders: state.activeOrders.map(order => order.id === stove.orderId ? { ...order, isCooking: false } : order),
    stoves: state.stoves.map(item => item.id === stoveId ? { ...item, isCooking: false, isDone: false,
      dishId: null, orderId: null, progress: 0, timeRemaining: 0, cookTimeTotal: 0 } : item),
  };
}
