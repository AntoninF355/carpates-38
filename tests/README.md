# Tests de jeu

`npm test` compile le jeu en mode « test » et joue les 8 scénarios essentiels dans Chrome (installé sur la machine) :

1. **Marcher** : clavier, clic, obstacles.
2. **L'épave** : l'atteindre de tous les côtés et la fouiller une seule fois.
3. **Entretenir le feu** : ramasser du bois, nourrir le feu, le rallumer.
4. **Laisser les jauges se vider** : alertes et conséquences.
5. **Récupérer les jauges** : feu, nourriture, cueillette, sommeil, santé.
6. **Les loups** : arrivée, feu, morsure, torche, fusée, lever du jour.
7. **Mourir et reprendre** au feu de camp.
8. **Les sons** : crépitement, hurlement, grognement, morsure, fusée.

D'autres fichiers couvrent l'IA des loups (09), l'équilibrage (10), l'interface (11), la sauvegarde (12), la forêt avec la cabane (13), Vasile et les chemins (14), la première nuit et le sac (15), les bulles de dialogue (16), le prologue en vol (17). Les autres fichiers passent le prologue avec Entrée.

Les entrées sont de vraies touches et de vrais clics. L'horloge du jeu est figée et avancée par les tests, et le hasard a une graine fixe. Le rendu consomme aussi du hasard : deux passages sont proches, pas identiques, et les seuils des tests gardent une marge.

## L'API `window.playtest`

Disponible avec `npm run dev` et dans les tests, retirée de la version publiée. Dans la console du navigateur :

```js
playtest.state()            // position, jauges, inventaire, feu, heure
playtest.nearby(10)         // objets interactifs proches
playtest.forest()           // sentier et porte de la cabane
playtest.wolves()           // état et position des loups
playtest.teleport(8, -5)
playtest.setHour(22)        // saute à 22 h
playtest.advanceHours(2)    // simule 2 h de jeu
playtest.setGauges({ warmth: 20 })
playtest.spawnWolves(3)
playtest.texts()            // indication en bas et bulle de dialogue
playtest.flight()           // le vol du prologue ; null au sol
playtest.fly(10)            // simule 10 s de vol
playtest.farewell()         // va droit à l'épave, juste après la chute
playtest.storm("boussole")  // va droit à un moment de la tempête (liste dans src/prologue/Storm.ts)
playtest.setStory("soiree")  // seul, soiree, mort… : Henri dans la cabane à cette étape
```

`PORT=4181 npm test` permet de lancer la suite dans plusieurs worktrees à la fois.
