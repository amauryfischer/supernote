# Prise en main

*Last Updated: 2026-12-01*

## Démarrer

```bash
pnpm install
pnpm build:packages     # obligatoire, l'app consomme les dist/
pnpm dev                # http://localhost:3100
```

⚠️ `pnpm build:packages` n'est pas optionnel. L'application importe les paquets par leur `dist/`, donc sans build elle ne démarre pas.

⚠️ Sous WSL, le port 3100 peut être tenu par un service Windows invisible de `ss` et `ps`. Vite dérive alors sur 3101 sans le dire, ce qui casse les origines OAuth. Si une connexion Google échoue par fermeture de popup, vérifie le port réel.

Au premier lancement, l'application demande un dossier de coffre. « Continuer sans dossier » bascule en mode dégradé, suffisant pour voir l'interface mais pas pour la recherche ni les bases.

## Vérifier

```bash
pnpm typecheck     # doit passer avant tout commit
pnpm lint          # garde des imports @heroui/react (liste blanche)
pnpm test:e2e      # 99 tests Playwright chromium dans 22 specs, à --workers=2
```

Il n'y a **pas de test unitaire** et c'est une décision. Ne crée pas de `*.test.ts`, ne réintroduis pas vitest. Le fichier `docs/dev/testing.md` dit le contraire : il est périmé, ignore-le.

## Tâches courantes

**Modifier un paquet `@supernote/*`.** Reconstruis-le, sinon rien ne change.
```bash
pnpm --filter @supernote/editor build
```

**Ajouter une propriété de champ persistée.** Quatre couches, et les adaptateurs écrits à la main sont ceux qu'on oublie. Voir [patterns.md](patterns.md), section « Pourquoi une propriété de champ disparaît au rechargement ».

**Déboguer le coffre.** En développement, le worker est exposé sous `window.__supernoteWorker`. Ses journaux sont réémis vers la console de l'onglet.

**Tester l'éditeur sans coffre.** Le banc `/dev/writing-surface` fait tourner l'éditeur complet. La persistance expire mais l'édition fonctionne. Les pages Notes, elles, sont inutilisables sans coffre.

**Ajouter une page.** Crée `apps/web/src/app/<route>/page.tsx`, enveloppe dans `<AppShell>`, déclare la route dans `router.tsx` en `lazy`, ajoute l'entrée dans `lib/navigation/catalog.ts`. Publie le chrome mobile avec `useMobileTitle`, `useMobileFab` (`false` masque le FAB, `null` laisse le « Nouveau » par défaut) et `useMobileHeaderActions` (la barre n'en affiche que la première, le reste part dans ⋮ ; l'ordre compte) ; une vue empilée sans route propre (fil mail, éditeur de template) publie son retour avec `useMobileBack`, qui capte aussi le geste retour du téléphone par une entrée d'historique sentinelle. Une page qui publie seulement une cible de route (`/archive` → `/notes`) passe `{ systemBack: false }`, sinon le retour système boucle entre les deux routes. Le provider vit dans `RootLayout`, donc la page elle-même peut appeler ces hooks.

**Ajouter un composant.** Passe par `@supernote/ui`. `pnpm lint` refuse tout import `@heroui/react` hors de la liste blanche de neuf noms (voir [patterns.md](patterns.md), section « Design system »).

## Où lire en premier

| Ta question | Le document |
|---|---|
| comment ça s'assemble | [architecture.md](architecture.md) |
| par où ça démarre | [entry-points.md](entry-points.md) |
| quel paquet est vivant | [modules.md](modules.md) |
| pourquoi ça ne persiste pas | [patterns.md](patterns.md) |
| quelles tables existent | [database.md](database.md) |
| comment on écrit ici | [coding-style.md](coding-style.md) |

## Ce qui ment

- **`docs/dev/`**, onze fichiers, décrit l'architecture Electron. `apps/desktop` n'existe plus.
- **`README.md`** annonce Node 20+, pnpm 9+ et un packaging Electron. C'est Node 22 et pnpm 11, et il n'y a plus d'application desktop.
- **`packages/views`** n'existe pas malgré son répertoire.

## Règles non négociables

Elles vivent dans `CLAUDE.md` à la racine, et dans `.claude/live-rules/`. En résumé : HeroUI v3 pour l'interface, le mobile traité dans le même mouvement que le desktop, TypeScript strict sans `any`, zéro test unitaire, commits conventionnels en français, et jamais de commit sans demande explicite.
