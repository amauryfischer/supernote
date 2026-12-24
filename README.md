# Supernote

**Le système de connaissance + CRM personnel local-first.**

Tes notes, tes contacts, tes projets, tes finances — tout sur ton disque, tout connecté, tout requêtable. Sans abonnement, sans cloud, sans compromis.

---

> Tolaria (filesystem-first) x Notion (blocs, bases de données) x Salesforce (CRM puissant) x Obsidian (backlinks, canvas, graphe) — sur ton bureau, pour toujours.

---

## Captures d'écran

```
[screenshot: éditeur principal avec blocs et wikilinks]
[screenshot: dashboard finance — net worth, actifs, prêts]
[screenshot: vue CRM contacts avec timeline d'interactions]
[screenshot: canvas Excalidraw + entités typées reliées]
```

---

## Installation rapide

**Prérequis :** Node.js 22.x, pnpm 11.x

```bash
git clone https://github.com/votre-org/supernote.git
cd supernote
pnpm install
pnpm build:packages   # obligatoire : l'app consomme les paquets par leur dist/
pnpm dev              # http://localhost:3100
```

Supernote est une PWA : pas d'application desktop à packager. Au premier lancement, l'app demande un dossier de coffre (File System Access API) ; « Continuer sans dossier » ouvre un mode dégradé suffisant pour découvrir l'interface.

Vérifier avant de proposer un changement :

```bash
pnpm typecheck   # TypeScript strict sur tout le monorepo
pnpm lint        # garde des imports @heroui/react
pnpm test:e2e    # suite Playwright (chromium)
```

---

## Ce que Supernote fait

### Editeur
- Blocs riches : texte, titres, listes, code (syntax highlight), tableaux, callouts, toggles
- Wikilinks `[[note]]`, mentions `@personne`, tags `#topic`, transclusion d'entités
- Blocs avancés : Mermaid, KaTeX, Excalidraw inline, canvas inline, Query block, Formula block, Button block
- Slash command `/` avec recherche, drag-and-drop de blocs
- Synced blocks : un bloc édité en un endroit, reflété partout
- Notes vocales auto-transcrites (whisper.cpp local), images OCR (Tesseract.js)
- Raccourci OS global pour capture rapide depuis n'importe quelle app

### CRM
- 4 types seed : Personne, Organisation, Projet, Interaction
- Champs riches : emails, téléphones, anniversaire, liens sociaux, photo, rôle, type de relation
- Relations typées avec labels directs et inverses (Jean `travaille chez` Acme, Acme `emploie` Jean)
- Timeline d'interactions par contact, vue "à relancer depuis X jours"
- Mentions `@Jean` dans n'importe quelle note → lien bidirectionnel automatique

### Finance
- Comptes (courant, épargne, PEA, CTO, assurance-vie, crypto)
- Actifs avec prix live opt-in : actions (Yahoo Finance), crypto (CoinGecko), immobilier manuel
- Prêts avec tableau d'amortissement calculé automatiquement
- Snapshots de patrimoine, évolution graphique dans le temps
- Objectifs financiers avec barre de progression et ETA

### Automations et routines
- 4 routines prêtes : email hebdo à un contact, rappel anniversaire, suivi "à relancer", brief du lundi
- Triggers : cron, alarme sur champ date, event entité, webhook
- Actions : notification OS, note dans Inbox, draft email, prompt LLM, script JS
- Interface no-code pour créer ses propres routines

### IA locale
- Auto-tagging proactif à chaque sauvegarde (Ollama + fallback embeddings ONNX)
- Suggestions d'entités à mentionner, détection d'actions dans les notes de réunion
- "Ask my notes" : RAG local avec Ollama
- Recherche hybride FTS5 + sémantique (vecteurs `all-MiniLM-L6-v2`, 100% local)
- Tout reste sur ta machine. Zero télémétrie.

### Sync et versioning
- Filesystem = source de vérité. Tes notes sont des fichiers `.md` lisibles partout.
- Historique git automatique dans le vault (commits debouncés, restauration par entité)
- Sync inter-appareils : git remote ou Syncthing (au choix), pas de CRDT
- Vault portable : copie le dossier sur Drive/Dropbox/USB, ouvre-le sur une autre machine

### Vues
- Table, Kanban, Galerie, Calendrier, Timeline/Gantt, Graphe, Map, Dashboard
- Sur n'importe quel type d'entité ou résultat de requête
- Filtres composés, tris, groupements, formules — vues sauvegardées dans le vault

### Plugins
- Sandbox iframe + API postMessage typée
- API plugin : blocs custom, commandes, panneaux sidebar, hooks pre/post-save
- Permissions explicites (lecture/écriture par type d'entité, réseau)
- Marketplace local-first (registry git, v2)

### Confidentialité
- 100% local par défaut. Aucun serveur requis.
- Vault en markdown lisible par VS Code, Obsidian, n'importe quel éditeur
- Import Obsidian themes (compat partielle)
- Chiffrement via OS (FileVault, BitLocker, LUKS) — pas de chiffrement applicatif supplémentaire

---

## Stack technique

| Couche | Technologie |
|---|---|
| App | SPA Vite 6 + React 19 + TypeScript strict, livrée en PWA (`vite-plugin-pwa`) |
| Routage | react-router-dom 6 |
| Base de données | SQLite WASM (`@sqlite.org/sqlite-wasm`, VFS OPFS) dans un Web Worker + FTS5 |
| IPC | tRPC 11 entre l'onglet et le worker du coffre |
| État | TanStack Query 5 |
| Validation | Zod |
| Éditeur | BlockNote (ProseMirror) + blocs custom |
| Canvas | Excalidraw |
| UI | HeroUI v3 + Tailwind v4 + Phosphor Icons |
| Formules | parser + évaluateur maison (saveur Coda) |
| IA générative | Ollama (optionnel, détection auto) |
| Co-édition / partage | Yjs + Hocuspocus |
| Tests | Playwright (e2e uniquement, pas de tests unitaires) |
| Build | Turborepo + pnpm workspaces |
| Production | `apps/web/server.mjs` (statique + synchro optionnelle), hébergé sur Scalingo |

---

## Structure du monorepo

```
supernote/
├── apps/
│   └── web/             # SPA Vite : interface, worker du coffre, serveur de prod
├── packages/
│   ├── core/            # Types + logique pure (schémas zod, markdown, ulid, chemins)
│   ├── ipc/             # Contrats tRPC partagés worker ↔ client
│   ├── formulas/        # Parser + évaluateur + stdlib de formules
│   ├── editor/          # Wrapper BlockNote + blocs custom
│   ├── canvas/          # Canvas Excalidraw + ponts
│   ├── ui/              # Tokens design + wrappers HeroUI v3
│   ├── ai/              # Pont Ollama, extraction, prompts
│   ├── search/          # Recherche plein texte + sémantique
│   ├── automations/     # Moteur de routines
│   ├── notifications/   # Notifications
│   ├── templates/       # Modèles de notes
│   ├── sync/            # Synchronisation entre appareils
│   ├── crypto/          # Chiffrement
│   ├── db/              # Schéma Prisma (serveur de synchro)
│   └── tsconfig/        # Config TypeScript partagée
├── tests/e2e/           # Specs Playwright
└── docs/
    ├── user/            # Documentation utilisateur
    ├── dev/             # Archive : décrit l'ancienne architecture Electron
    └── ROADMAP.md
```

Les paquets `@supernote/*` sont consommés par leur `dist/` : après modification d'un paquet, `pnpm --filter @supernote/<nom> build`.

---

## Documentation

- [Documentation utilisateur](docs/user/README.md) — premiers pas, éditeur, CRM, finance, IA, sync
- [Documentation dev](docs/dev/README.md) — archive de l'architecture Electron d'origine (périmée)
- [Roadmap](docs/ROADMAP.md) — ce qui est fait, ce qui vient, v1.0
- [Contribuer](CONTRIBUTING.md) — setup repo, conventions, PRs

---

## Licence

MIT — voir [LICENSE](LICENSE).

Supernote est un projet indépendant. Aucune affiliation avec Rocketbook ou tout autre produit du même nom.
