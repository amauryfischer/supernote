/**
 * Où l'IA locale a le droit de tourner.
 *
 * Décision produit : **aucun traitement IA sur mobile**. Le téléphone est un
 * carnet de capture — on y écrit, la synchronisation ramène le texte, et c'est
 * le poste fixe qui extrait, tague et range. Trois raisons : Ollama n'existe
 * pas sur mobile, une passe locale y coûterait la batterie, et les boucles de
 * fond sont sur le chemin du freeze mobile diagnostiqué.
 *
 * Ce garde couvre les *traitements* (extraction, classement, marges,
 * auto-titre, auto-tag), pas la consultation : les tags et suggestions déjà
 * produits restent lisibles et modifiables au doigt.
 */

/** Même seuil que le shell mobile (`useIsMobile`), gardé indépendant pour
 *  rester appelable hors React. */
const MOBILE_MAX_WIDTH = 767;

const AI_ON_KEY = "supernote.ai.on";

/** Réglage « Activer l'IA », par appareil. Coupé par défaut : le modèle local sature la machine. */
export function isAiOn(): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(AI_ON_KEY) === "1";
  } catch {
    return false;
  }
}

export function setAiOn(on: boolean): void {
  try {
    window.localStorage.setItem(AI_ON_KEY, on ? "1" : "0");
  } catch {
    /* stockage refusé : l'IA reste coupée */
  }
}

function isPhone(): boolean {
  try {
    return window.matchMedia(`(max-width: ${MOBILE_MAX_WIDTH}px)`).matches;
  } catch {
    // matchMedia absent : on ne peut pas conclure « desktop », donc on
    // s'abstient plutôt que de lancer une passe sur un appareil inconnu.
    return true;
  }
}

export function isAiRuntimeAllowed(): boolean {
  return typeof window !== "undefined" && isAiOn() && !isPhone();
}

/** Raison affichable quand l'IA est volontairement en retrait. */
export function aiPausedNotice(): string {
  return isPhone()
    ? "IA en pause sur mobile — l'analyse se fera au retour sur l'ordinateur."
    : "IA coupée. Pour la rallumer : Réglages → IA & Ollama → Activer l'IA.";
}
