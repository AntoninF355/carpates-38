import { defineConfig } from "@playwright/test";

/** PORT permet de lancer la suite dans plusieurs worktrees à la fois. */
const port = Number(process.env.PORT ?? 4173);

export default defineConfig({
  testDir: "tests",
  timeout: 90_000,
  // L'horloge du jeu est pilotée par les tests : la charge de la machine ne change pas les résultats.
  fullyParallel: true,
  // Un seul Chrome par défaut, pour ménager le processeur ; `npm test -- --workers=4` va plus vite.
  workers: 1,
  expect: { timeout: 2_000 },
  reporter: [["list"], ["json", { outputFile: "test-results/results.json" }]],
  use: {
    baseURL: `http://localhost:${port}`,
    channel: "chrome",
    viewport: { width: 1280, height: 720 },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    launchOptions: { args: ["--use-angle=metal", "--autoplay-policy=user-gesture-required"] },
  },
  // Compilation en mode « test » : mêmes fichiers que la version publiée, plus l'API window.playtest.
  webServer: {
    command: `npx vite build --mode test --outDir dist-test && npx vite preview --outDir dist-test --port ${port} --strictPort`,
    port,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
