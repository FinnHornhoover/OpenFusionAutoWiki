import { useParams } from 'react-router-dom';
import type { CraftingRecipe } from '../data/types';
import { craftingRecipeName, isCombinedCraftingRecipe } from '../data/crafting';
import CraftingRecipeView from './CraftingRecipeView';
import ItemGroupDropdown from './ItemGroupDropdown';

export default function CraftingDropdown({ recipes, currentItemId }: { recipes: CraftingRecipe[]; currentItemId: string }) {
  const { build } = useParams();
  const visible = [...new Map(recipes.filter(recipe => !isCombinedCraftingRecipe(recipe)).map(recipe => [recipe.id, recipe])).values()];
  return <ItemGroupDropdown summary={`Crafting (${visible.length})`} className="item-crafting-dropdown" groups={visible.map(recipe => ({
    key: recipe.id,
    title: craftingRecipeName(recipe),
    href: `/${build}/crafting#recipe-${recipe.id}`,
    content: <CraftingRecipeView recipe={recipe} showHeading={false} currentItemId={currentItemId} />,
  }))} />;
}
