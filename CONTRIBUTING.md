# Workflow Git

Un gitflow simplifié : deux branches permanentes, des branches courtes pour chaque travail, pas de branche de release.

## Branches

| Branche | Rôle | Part de | Revient dans |
|---|---|---|---|
| `main` | Versions jouables et stables, chacune marquée d'un tag | — | — |
| `develop` | Intégration : la version en cours de développement | `main` | `main` (à chaque version) |
| `feature/<nom>` | Une mécanique ou un contenu (`feature/jauges-survie`) | `develop` | `develop` |
| `fix/<nom>` | Un bug trouvé sur `develop` (`fix/collision-epave`) | `develop` | `develop` |
| `hotfix/<nom>` | Un bug urgent sur une version publiée | `main` | `main` puis `develop` |

Règles :

- On ne committe jamais directement sur `main` ni sur `develop`.
- Une branche = un sujet. Elle vit quelques jours au plus.
- Les noms de branches sont en minuscules, avec des tirets, sans accents.

## Cycle de travail

```bash
git switch develop && git pull
git switch -c feature/jauges-survie
# ... commits ...
git push -u origin feature/jauges-survie
```

Puis une pull request vers `develop` sur GitHub. Avant de fusionner : `npm run build` passe, et le jeu se lance sans erreur dans la console.

## Publier une version

Quand `develop` est stable et jouable :

1. Pull request `develop` → `main`.
2. Après la fusion, tag sur `main` : `git tag -a v0.2.0 -m "Survie de base"` puis `git push origin v0.2.0`.

Numérotation `vMAJEUR.MINEUR.CORRECTIF` :

- `0.x` pendant le prototype ; chaque jalon augmente le chiffre du milieu.
- Une correction sans nouveauté augmente le dernier chiffre (`v0.2.1`).
- `v1.0.0` = la première version jouable du document de conception (prologue → fin de la première nuit).

| Version | Jalon |
|---|---|
| v0.1.0 | Scène isométrique, déplacement, feu, jour/nuit |
| v0.2.0 | Jauges de survie et feu à entretenir |
| v0.3.0 | Loups la nuit, repères sonores |
| v0.4.0 | Zone 1 : l'épave et la récupération d'objets |
| v0.5.0 | Zone 2 : Vasile et la cabane |
| v1.0.0 | Prologue + scène de la première nuit |

## Messages de commit

Format : `type: description en français, à l'impératif`.

| Type | Usage |
|---|---|
| `feat` | Nouvelle fonctionnalité de jeu |
| `fix` | Correction de bug |
| `perf` | Performances |
| `refactor` | Réorganisation du code sans changement visible |
| `art` | Modèles, couleurs, sons, ambiance |
| `docs` | Documentation |
| `chore` | Outillage, dépendances, configuration |

Exemple : `feat: ajoute la jauge de froid et son effet près du feu`.
