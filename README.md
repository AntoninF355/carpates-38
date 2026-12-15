# Carpates, 1938 — prototype

Jeu de survie en 3D isométrique (Babylon.js + TypeScript + Vite).

```bash
npm install
npm run dev
```

Puis ouvrir http://localhost:5173.

## Commandes
- ZQSD / WASD ou clic maintenu : marcher (clic sur un objet : y aller et agir)
- F : agir (ramasser du bois, cueillir, fouiller l'épave, nourrir le feu)
- R : manger · V : dormir (près du feu)
- G : allumer une torche au feu (1 bois, 2 h de jeu) · X : tirer une fusée (l'épave en contient 2)
- A / E (Q / E en QWERTY) : tourner la caméra
- Molette : zoom
- N : avancer de 3 h · T : temps accéléré (débogage)

## Organisation
- `src/game/Game.ts` : boucle de jeu, entrées, ombres
- `src/game/terrain.ts` : relief et hauteur du sol
- `src/game/world.ts` : sapins, rochers, épave, collisions
- `src/game/Player.ts` : Henri, déplacement, animation
- `src/game/Campfire.ts` : feu, lumière, flammes
- `src/game/DayNight.ts` : cycle jour/nuit, ciel, brouillard
- `src/game/Snow.ts`, `Footprints.ts` : neige et empreintes
- `src/game/Survival.ts` : jauges (chaleur, nourriture, énergie, santé) et leurs taux
- `src/game/Interactables.ts` : bois, églantiers, épave
- `src/game/Wolves.ts` : meute de loups (apparition la nuit, rôde, charge, fuite)
- `src/game/Tools.ts` : torche et fusée éclairante
- `src/audio/Sound.ts` : sons générés (vent, feu, hurlements, grognements, fusée)
- `src/ui/Hud.ts` : interface (jauges, inventaire, messages, sommeil, mort)
