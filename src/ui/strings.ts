/** Texts shown on the bar, in ASCII. */

export type Language = "fr" | "en";

const FR = {
  leave: "Sortir",
  leaveNow: "Sortir !",
  every: "Toutes les",
  tooLate: "Trop tard",
  none: "Aucun passage",
  unknownStop: "Arret inconnu",
  loading: "Chargement",
  updating: "Maj...",
  stale: "Pas a jour",
  noSlot: "Aucune ligne",
  noKey: "Cle PRIM absente",
  badKey: "Cle PRIM refusee",
  noWifi: "Pas de Wi-Fi",
  openSettings: "Voir reglages",
  quota: "Quota atteint",
  resumes: "Reprise auto",
  serverDown: "PRIM indisponible",
  retrying: "Nouvel essai...",
  paused: "En pause",
  resumesAt: "Reprise a",
};

export type Strings = typeof FR;

const EN: Strings = {
  leave: "Leave",
  leaveNow: "Leave !",
  every: "Every",
  tooLate: "Too late",
  none: "No departure",
  unknownStop: "Unknown stop",
  loading: "Loading",
  updating: "Updating",
  stale: "Outdated",
  noSlot: "No line set",
  noKey: "No PRIM key",
  badKey: "PRIM key refused",
  noWifi: "No Wi-Fi",
  openSettings: "Open settings",
  quota: "Quota reached",
  resumes: "Resumes later",
  serverDown: "PRIM is down",
  retrying: "Retrying...",
  paused: "Paused",
  resumesAt: "Resumes at",
};

/** The texts in use, set once at start. */
export const t: Strings = { ...FR };

export function setLanguage(language: Language): void {
  Object.assign(t, language === "en" ? EN : FR);
}
