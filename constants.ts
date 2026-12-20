
import { Ingredient, Recipe, IngredientId } from './types';

export const GAME_STAGE_HEIGHT = 1635;
export const GAME_DURATION = 300; // 5 minutes
export const SHIFT_URGENT_TIME = 60;
export const SHIFT_BELL_TIME = 30;
export const INITIAL_MONEY = 100; 
export const STOVE_COUNT = 4; // 最大灶台数
export const INITIAL_STOVES = 2; // 初始可用灶台数
export const STOVE_INSTALL_COST = 100; // 安装一个新灶台的费用
export const STOVE_INSTALL_TIME = 40; // 安装一个新灶台需要的时间（秒）

export const getRecipeProfit = (recipe: Recipe, ingredients: Partial<Record<IngredientId, Ingredient>> = {}): number => recipe.salePrice -
  Object.entries(recipe.ingredients).reduce((cost, [id, count]) =>
    cost + (ingredients[id as IngredientId]?.price ?? 0) * (count ?? 0), 0);
