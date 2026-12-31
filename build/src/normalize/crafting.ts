import AdmZip from 'adm-zip';
import { writeIndex } from '../chunk.js';
import type { IconMap } from '../icons.js';
import { itemRef } from './refs.js';
import type { CraftingIngredient, CraftingRecipe, Ref } from './types.js';

interface RawItem { TypeID?: number; ItemID?: number; Name?: string; Icon?: string }
interface RawIngredient {
  Slot?: number; TypeID?: number; ItemID?: number; Type?: string; Option?: number;
  Quantity?: number; QuantityMode?: string; Action?: string;
  Item?: RawItem | null; AppearanceItem?: RawItem | null; AppearanceItemID?: number;
}
interface RawRecipe { ID?: number; Inputs?: RawIngredient[]; Outputs?: RawIngredient[] }

function describeIngredients(items: CraftingIngredient[]): string {
  return items.map(item => {
    const name = (item.appearance ?? item.item)?.name || `Any ${item.type.toLowerCase()}`;
    return `${item.quantity > 1 ? `${item.quantity}× ` : ''}${name}`;
  }).join(' + ');
}

/** Only standalone-item recipes are exposed; croc-potted variants are omitted. */
export function readCraftingRecipes(zip: AdmZip, iconMap: IconMap): CraftingRecipe[] {
  const entry = zip.getEntry('info/crafting_info.json');
  if (!entry) return [];
  const raw = JSON.parse(entry.getData().toString('utf8')) as Record<string, RawRecipe>;
  const ref = (item: RawItem | null | undefined, type: number, id: number): Ref | null =>
    (item?.TypeID ?? type) < 0 ? null : itemRef(item?.TypeID ?? type, item?.ItemID ?? id, item?.Name ?? '', item?.Icon ?? '', iconMap);
  const ingredient = (part: RawIngredient, index: number): CraftingIngredient => ({
    slot: part.Slot ?? index + 1, typeId: part.TypeID ?? -1, itemId: part.ItemID ?? -1,
    type: part.Type ?? 'Item', option: part.Option ?? -1,
    quantity: part.Quantity ?? 1, quantityMode: part.QuantityMode ?? 'exact', action: part.Action ?? '',
    item: ref(part.Item, part.TypeID ?? -1, part.ItemID ?? -1),
    appearance: ref(part.AppearanceItem, part.TypeID ?? -1, part.AppearanceItemID ?? -1),
  });
  return Object.entries(raw).flatMap(([key, recipe]) => {
    const id = recipe.ID ?? Number(key);
    if (!Number.isSafeInteger(id) || id <= 0) return [];
    if ([...(recipe.Inputs ?? []), ...(recipe.Outputs ?? [])].some(part => Boolean(part.AppearanceItem)
      || (part.AppearanceItemID ?? -1) > 0
      || (part.TypeID ?? -1) >= 0 && (part.TypeID ?? -1) <= 3 && (part.Option ?? 0) > 65535)) return [];
    const inputs = (recipe.Inputs ?? []).map(ingredient), outputs = (recipe.Outputs ?? []).map(ingredient);
    if (!outputs.length) return [];
    return [{ id, name: `${describeIngredients(inputs)} ⟶ ${describeIngredients(outputs)}`, inputs, outputs }];
  }).sort((a, b) => a.id - b.id);
}

export async function normalizeCrafting(zipPath: string, slug: string, iconMap: IconMap): Promise<{ count: number }> {
  const recipes = readCraftingRecipes(new AdmZip(zipPath), iconMap);
  await writeIndex(slug, 'crafting', recipes);
  return { count: recipes.length };
}
