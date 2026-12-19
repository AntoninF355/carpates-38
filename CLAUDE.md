# Carpates, 1938

Jeu de survie en 3D isométrique, web d'abord (Babylon.js + TypeScript + Vite). Le mobile viendra plus tard.

- Document de conception (histoire, mécaniques, technologies) : https://claude.ai/artifact/GLGtnPGJ818BW3GmQqRA6o
- Langue : réponses, commentaires de code et messages de commit en français.

## Git

Suivre [CONTRIBUTING.md](CONTRIBUTING.md) :

- Ne jamais committer sur `main` ni sur `develop` : créer `feature/<nom>` ou `fix/<nom>` depuis `develop`.
- Messages de commit `type: description` (feat, fix, perf, refactor, art, docs, chore).
- Pull request vers `develop` ; `develop` → `main` seulement pour publier une version, avec un tag.

## Vérifier avant de proposer une fusion

- `npm run build` sans erreur.
- `npm run typecheck` et `npm test` sans erreur (scénarios de jeu, voir [tests/README.md](tests/README.md)).
- Lancer le jeu (`npm run dev`, port 5173), le tester dans le navigateur, console sans erreur.
