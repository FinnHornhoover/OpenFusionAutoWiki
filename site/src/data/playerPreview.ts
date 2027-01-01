import type { AvatarAppearanceCatalog, PreviewVariant } from '../../../shared/objects';
import type { EditorPlayer } from './playerEditor';
import { appearanceColors, previewColor } from './playerAppearance';

/** Apply the saved hairstyle, face, colors and proportions after clothing composition. */
export function applyPlayerAppearance(outfit: PreviewVariant, base: PreviewVariant, catalog: AvatarAppearanceCatalog, appearance: EditorPlayer['appearance'], build: string): PreviewVariant {
  if (!appearance) return outfit;
  const parts = (outfit.parts ?? []).map(part => {
    const slot = part.slot;
    if (slot !== 'hair' && slot !== 'face') return part;
    const choices = slot === 'hair' ? catalog.hair : catalog.faces;
    const id = slot === 'hair' ? appearance.HairStyle : appearance.FaceStyle;
    const choice = choices.find(c => c.id === id && c.gender === outfit.gender);
    // Older item recipes identify cutouts by their model; new recipes carry an explicit cut.
    const original = base.parts?.find(p => p.slot === slot);
    const cut = part.cut ?? (part.model === original?.model ? 1 : 2);
    const replacement = choice?.cuts[cut];
    if (!replacement) return part;
    return { ...replacement, primary: slot === 'face' ? choice?.eyes?.[appearance.EyeColor] ?? replacement.primary : replacement.primary };
  });
  const colors = appearanceColors(build);
  return { ...outfit, parts,
    skin: previewColor(colors.SkinColor[appearance.SkinColor - 1]) ?? outfit.skin,
    hair: previewColor(colors.HairColor[appearance.HairColor - 1]) ?? outfit.hair,
    height: 1 - appearance.Height / 4, shape: appearance.Body / 2,
    shaderNames: { ...outfit.shaderNames, ...catalog.shaderNames } };
}
