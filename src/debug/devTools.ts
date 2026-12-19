/** Vrai avec `npm run dev` et dans les tests ; faux dans la version publiée. */
export const DEV_TOOLS = import.meta.env.DEV || import.meta.env.MODE === "test";
