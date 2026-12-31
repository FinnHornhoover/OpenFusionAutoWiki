import type { CraftingIngredient, CraftingRecipe } from './types';

export function craftingRecipeName(recipe: CraftingRecipe): string {
  const describe = (items: CraftingIngredient[]) => items.map(item => {
    const name = (item.appearance ?? item.item)?.name || `Any ${item.type.toLowerCase()}`;
    return `${item.quantity > 1 ? `${item.quantity}× ` : ''}${name}`;
  }).join(' + ');
  return `${describe(recipe.inputs)} ⟶ ${describe(recipe.outputs)}`;
}

export function isCombinedCraftingRecipe(recipe: CraftingRecipe): boolean {
  return recipe.inputs.concat(recipe.outputs).some(item => Boolean(item.appearance)
    || item.typeId >= 0 && item.typeId <= 3 && item.option > 65535);
}
