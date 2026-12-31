import { Fragment } from 'react';
import type { CraftingIngredient, CraftingRecipe } from '../data/types';
import { ItemGroupItem } from './ItemGroupDropdown';
import { craftingRecipeName, isCombinedCraftingRecipe } from '../data/crafting';
import './CraftingRecipeView.css';

function Ingredient({ ingredient, currentItemId }: { ingredient: CraftingIngredient; currentItemId?: string }) {
  const item = ingredient.appearance ?? ingredient.item;
  const action = ingredient.action === 'Consumed' ? 'Consumes' : ingredient.action === 'Transformed' ? 'Transforms' : ingredient.action === 'Output' ? 'Produces' : 'Requires';
  return <div className="crafting-ingredient">
    <small className="muted crafting-action">{action} {ingredient.quantityMode === 'minimum' && action === 'Requires' ? 'at least ' : ''}×{ingredient.quantity}</small>
    {item ? <ItemGroupItem entity={item} current={String(item.id) === currentItemId} /> : <span>Any {ingredient.type.toLowerCase()}</span>}
  </div>;
}

function IngredientGroup({ ingredients, label, currentItemId }: { ingredients: CraftingIngredient[]; label: string; currentItemId?: string }) {
  return <div className="crafting-items" role="group" aria-label={label}>{ingredients.map((ingredient, i) => <Fragment key={`${ingredient.slot}-${i}`}>
    {i > 0 && <span className="crafting-operator crafting-plus" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="M12 5v14M5 12h14" /></svg></span>}
    <Ingredient ingredient={ingredient} currentItemId={currentItemId} />
  </Fragment>)}</div>;
}

export default function CraftingRecipeView({ recipe, showHeading = true, currentItemId }: { recipe: CraftingRecipe; showHeading?: boolean; currentItemId?: string }) {
  if (isCombinedCraftingRecipe(recipe)) return null;
  return <div className="crafting-recipe">
    {showHeading && <div className="crafting-recipe-heading"><strong>{craftingRecipeName(recipe)}</strong></div>}
    <div className="crafting-flow">
      <IngredientGroup ingredients={recipe.inputs} label="Inputs" currentItemId={currentItemId} />
      <span className="crafting-operator crafting-arrow" aria-hidden="true"><svg viewBox="0 0 40 32" focusable="false"><path d="M4 16h32M25 5l11 11-11 11" /></svg></span>
      <IngredientGroup ingredients={recipe.outputs} label="Outputs" currentItemId={currentItemId} />
    </div>
  </div>;
}
