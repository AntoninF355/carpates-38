import type { StorySave } from "./Story";
import type { Gauge, Inventory } from "./Survival";

/** À augmenter dès que le contenu enregistré ou la disposition des objets du monde change : les anciennes parties sont alors ignorées. */
export const SAVE_VERSION = 4;

export interface SaveData {
  version: number;
  day: number;
  time: number;
  player: { x: number; z: number };
  gauges: Record<Gauge, number>;
  inventory: Inventory;
  /** Combustible de chaque foyer, et rang du dernier où Henri s'est réchauffé. */
  fuels: number[];
  lastFire: number;
  torchHours: number;
  /** Objets du monde, dans l'ordre de leur création (toujours le même). */
  items: { available: boolean; respawnAt: number }[];
  /** Nuit dont la meute a déjà été chassée ; -1 sinon. Une meute encore là revient après le chargement. */
  packGoneNight: number;
  metWolves: boolean;
  bitten: boolean;
  /** Lieux déjà découverts : leur message ne s'affiche qu'une fois. */
  found: string[];
  story: StorySave;
}

const DB = "carpates-1938";
const STORE = "parties";
const KEY = "auto";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/** La partie enregistrée dans le navigateur (IndexedDB). Une seule, écrasée à chaque sauvegarde. */
export class SaveStore {
  private db: Promise<IDBDatabase> | null = null;
  private writing: Promise<boolean> | null = null;
  private next: SaveData | null = null;

  private open() {
    return (this.db ??= openDb());
  }

  /** La partie enregistrée, ou null si elle est absente, illisible ou d'une ancienne version. */
  async read(): Promise<SaveData | null> {
    try {
      const db = await this.open();
      const data = await new Promise<SaveData | undefined>((resolve, reject) => {
        const r = db.transaction(STORE).objectStore(STORE).get(KEY);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      return data?.version === SAVE_VERSION ? data : null;
    } catch {
      return null; // stockage refusé par le navigateur : on joue sans sauvegarde
    }
  }

  /** Enregistre. Pendant une écriture, seule la partie la plus récente attend son tour. Renvoie false en cas d'échec. */
  write(data: SaveData): Promise<boolean> {
    this.next = data;
    return (this.writing ??= this.flush().finally(() => (this.writing = null)));
  }

  private async flush(): Promise<boolean> {
    try {
      const db = await this.open();
      while (this.next) {
        const data = this.next;
        this.next = null;
        await new Promise<void>((resolve, reject) => {
          const t = db.transaction(STORE, "readwrite");
          t.objectStore(STORE).put(data, KEY);
          t.oncomplete = () => resolve();
          t.onabort = () => reject(t.error);
        });
      }
      return true;
    } catch {
      this.next = null;
      return false;
    }
  }
}
