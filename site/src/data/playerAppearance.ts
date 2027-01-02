import type { Color } from '../../../shared/objects';
import type { AppearanceField, EditorCatalog, EditorPlayer } from './playerEditor';

// Client customization colors, in database index order (IDs start at 1).
const skin = ["#3A2719", "#5B4B29", "#654F3A", "#976854", "#8A7762", "#978153", "#B78168", "#B5936E", "#E5BA8D", "#EDD9A0", "#F8D6CC", "#D3DBE0", "#472B20", "#5A372B", "#6C483A", "#917568", "#9E7C5F", "#C7916F", "#B57C43", "#BA885D", "#D4A57F", "#EBBA7D", "#FFC8BE", "#FAE6D1", "#4D3A49", "#5C4A58", "#826979", "#916B76", "#AF7577", "#DA9D9D", "#672D22", "#7C372E", "#A15140", "#B16040", "#B47B54", "#DDA077", "#FCFF38", "#FF6A00", "#C12D24", "#B8E11D", "#9FD29D", "#51A45F", "#5DFBFF", "#5DBFFF", "#237CDE", "#8669B6", "#F593F3", "#F2F2F7"];
const hair = ["#FEFEFE", "#8A909C", "#0E0E0E", "#DB929B", "#934931", "#D73E09", "#BAC7E7", "#89139F", "#410A9E", "#6FCEB3", "#0FD10A", "#197D2A", "#EFE9AB", "#EFD869", "#0A99F6", "#F18507", "#7D5144", "#502F2A", "#F5EFE0", "#9A8E80", "#1E1A18", "#C8848C", "#7A4228", "#B84818", "#8AAAC0", "#6A4880", "#381868", "#5A9878", "#789828", "#384A18", "#E8D898", "#C89020", "#2878C0", "#C45010", "#8A6040", "#483020", "#E6FFFF", "#C5ADBC", "#221B2F", "#00F0FF", "#00A6FF", "#0051FF", "#7A00FF", "#D400FF", "#FF00C8", "#FF0066", "#FF2400", "#FF6A00", "#FFB000", "#FFF200", "#C6FF00", "#5BFF00", "#00FF85", "#00FFCC"];
const eye = ["#C8DC46", "#0852CA", "#0D8D27", "#7F4820", "#000000", "#28FFE7", "#AA28FF", "#FF28D9", "#FF284A", "#FFFFFF"];

export const bodyNames = ['Heavy', 'Medium', 'Light'];
export const heightNames = ['Shortest', 'Short', 'Medium', 'Tall', 'Tallest'];
export function appearanceColors(build: string) {
  const retro = build === 'retrobution';
  return { SkinColor: skin.slice(0, retro ? 36 : 12), HairColor: hair.slice(0, retro ? 54 : 18), EyeColor: eye.slice(0, retro ? 10 : 5) };
}

export function appearanceChoices(field: AppearanceField, gender: number, build: string, catalog?: EditorCatalog['appearance']): number[] {
  const range = (start: number, end: number) => Array.from({ length: end - start + 1 }, (_, index) => start + index);
  if (field === 'Gender') return [1, 2];
  if (field === 'Body') return bodyNames.map((_, index) => index);
  if (field === 'Height') return heightNames.map((_, index) => index);
  const colors = appearanceColors(build);
  if (field === 'EyeColor' || field === 'HairColor' || field === 'SkinColor') return colors[field].map((_, index) => index + 1);
  if (field === 'HairStyle') return catalog ? catalog.hairstyles.filter(style => style.gender === gender).map(style => style.id) : gender === 1 ? range(1, 23) : range(25, 45);
  return catalog ? catalog.faces.filter(style => style.gender === gender).map(style => style.id)
    : gender === 1 ? [...range(1, 5), ...(build === 'retrobution' ? [11, 13] : [])] : [...range(6, 10), ...(build === 'retrobution' ? [12, 14] : [])];
}

export function randomPlayerAppearance(build: string, catalog?: EditorCatalog['appearance'], random = Math.random): NonNullable<EditorPlayer['appearance']> {
  const pick = (choices: number[]) => choices[Math.floor(random() * choices.length)];
  const gender = pick([1, 2]);
  const choose = (field: AppearanceField) => pick(appearanceChoices(field, gender, build, catalog));
  return { Gender: gender, Body: choose('Body'), Height: choose('Height'), HairStyle: choose('HairStyle'), FaceStyle: choose('FaceStyle'), HairColor: choose('HairColor'), EyeColor: choose('EyeColor'), SkinColor: choose('SkinColor') };
}

export function previewColor(hex: string | undefined): Color | undefined {
  return hex ? [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16) / 255).concat(1) as Color : undefined;
}
