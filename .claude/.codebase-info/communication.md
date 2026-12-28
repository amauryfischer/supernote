# Communication

*Last Updated: 2026-12-02*

Trois canaux : le thread principal parle au worker, le worker parle au thread principal, et l'application parle au serveur de synchronisation.

## Thread principal vers worker

Un lien tRPC personnalisé, `browserVaultLink` dans `apps/web/src/lib/trpc/browser-link.ts`, posé sur `postMessage`.

Chaque requête reçoit un identifiant `rpc-N`, part sous la forme `{ id, path, type, input }`, et se résout via une table d'attente sur la réponse `{ id, ok, result | error }`.

| Contrainte | Valeur | Effet |
|---|---|---|
| Timeout par requête | 15 s | au-delà, l'appel échoue côté interface même si le worker travaille encore |
| Timeout d'amorçage | 30 s | réarmé à chaque tick d'indexation, donc un long réindex ne le déclenche pas |
| File d'attente | oui | les requêtes envoyées avant `VAULT_READY` sont mises en file, pas rejetées |

La mise en file est délibérée : sans elle, un appel précoce retomberait silencieusement en mode dégradé.

Le worker est un singleton de module. Un redémarrage, par exemple après un rechargement à chaud, rejoue automatiquement le dernier message d'initialisation connu. En développement il est exposé sous `window.__supernoteWorker`, ce qui est le point d'entrée pour déboguer une procédure à la main.

## Worker vers thread principal

Le protocole vit dans `worker-protocol.ts`.

| Message | Rôle |
|---|---|
| `VAULT_READY`, `VAULT_ERROR` | fin d'amorçage, succès ou échec |
| `INDEX_PROGRESS` | avancement de l'indexation, réarme le timeout |
| `ENTITY_CHANGE` | une mutation locale, relayée vers la synchronisation |
| `{ __log: "..." }` | réémission des `console.*` du worker |

Cette dernière enveloppe existe parce qu'un worker n'a pas de console partagée avec l'onglet. Sans elle, les journaux du coffre seraient invisibles.

## Synchronisation en ligne

Transport asymétrique : flux SSE descendant sur `GET /api/sync/stream`, POST montant sur `POST /api/sync/push`. Une sonde `GET /api/sync/info?vault=` précède, pour détecter si le service est actif, connaître son epoch et savoir si le salon est verrouillé (`locked`).

**Pièces jointes.** Les ops ne portent que la ligne. Les octets passent à part par `/api/sync/blob?vault&path` (POST pour envoyer, GET/HEAD pour lire, même authentification que le salon), sous deux régimes :

- **Images de note** (`_attachments/`), clé = chemin : `apps/web/src/lib/vault-file-adapter.ts` pousse au collage et au premier affichage si le serveur ne l'a pas (`hasBlob`/`pushBlob`), et tire l'image absente (`pullBlob`, `apps/web/src/lib/online-sync/client.ts`).
- **Pièces jointes du coffre** (PDF, Office, image déposée ; test `isSyncedAttachment` dans `lib/attachments-path.ts`, qui exclut pointeurs Google, `_attachments/` et montages), clé = empreinte `@sha256/<hash>` (`attachmentBlobKey`), l'empreinte voyageant dans `fields.attachmentHash`. Le réindex la calcule à l'adoption et appelle `onEntityCreated`, seule création hors `entitiesCreate` ; `vault.writeFile` la met à jour et émet une op quand le contenu change (nouvelle version déposée sous le même nom). `OnlineSyncProvider` envoie les octets de chaque op de pièce jointe (`lib/online-sync/attachment-bytes.ts`) 10 s après la dernière version du même fichier, un envoi à la fois : les visionneuses enregistrent 1 s après chaque modification, et chaque version envoyée resterait sur le serveur, qui ne supprime jamais un blob. Les envois en attente sont notés dans une file durable, reprise au démarrage puis toutes les 5 min. À la réception, `syncApplyOps` n'écrit la ligne qu'avec le bon fichier sur disque : octets reçus dans `files` et vérifiés par empreinte, ou version locale identique. Sinon il renvoie l'id dans `missing`, et l'op attend en localStorage avant d'être rejouée avec ses octets, une à la fois, avec recul exponentiel dès 15 s (vérifié chaque minute et à chaque lot reçu), 30 jours au plus. ⚠️ Le curseur avance même quand `applyOps` saute une op : sans cette file, une pièce jointe arrivée avant ses octets serait perdue. Limites : 32 Mo par fichier (corps maximal du serveur), au-delà le fichier reste sur son appareil ; une pièce jointe adoptée avant ce mécanisme n'a pas d'empreinte et ne voyage pas. La visionneuse (`useAttachmentBlob`) lit en local seulement.

**Canvas.** La scène voyage inline dans les champs de l'op, `entitiesGet` hydratant le `.excalidraw` voisin. `syncApplyOps` la réécrit dans le `.excalidraw` du receveur ; une op sans scène garde la scène locale au lieu de l'écraser. `sync.snapshot` hydrate aussi les scènes, et `seed()` envoie l'instantané par paquets de 4 Mo.

**Concurrence.** `syncApplyOps` prend `runSerialized(op.entityId)` pour chaque op, le verrou d'`entitiesUpdate` : une édition locale du même id ne s'intercale plus entre fichier et ligne.

⚠️ **Renommage et déplacement distants.** `syncApplyOps` (`sync-routes.ts`) doit supprimer l'ancien `.md` (ou l'ancien fichier d'une pièce jointe, après copie des octets) quand le chemin change, sauf si une autre entité a repris ce chemin : sinon le reindex toutes les 30 s re-pointe l'entité sur la copie périmée, lui redonne un `updatedAt` récent, et l'ancien titre/dossier repart vers les autres appareils. Le reindex ignore aussi une copie dont l'entité a encore son fichier courant sur disque. Toute mutation qui change `filePath` en masse (`folders.rename`, `folders.delete`) doit appeler les hooks `onEntityUpdated`/`onEntityDeleted`, seuls émetteurs d'ops. `folders.rename` déplace les pièces jointes (PDF, images, pointeurs `.gdoc`) octet pour octet ; seul un `.md` est réécrit depuis la base, avec son canvas `.excalidraw` voisin. Un fichier dont le déplacement échoue garde sa ligne ; une ligne sans fichier local (reçue par la synchro) suit sans rien déplacer ; l'ancien dossier n'est retiré que vide (`deleteEmptyVaultDirectory`). `entities.update` déplace aussi les octets d'une pièce jointe dont le chemin change : laissée en place, le reindex l'adoptait sous un nouvel id. Les dossiers vides, leurs couleurs et leur ordre ne sont pas synchronisés.

**Salons protégés.** Un salon peut porter un mot de passe. Il voyage dans le champ `token` du client, le même que `SYNC_TOKEN` (en-tête `x-sync-token`, `?token=` pour le stream, faute d'en-tête possible sur `EventSource`). `POST /api/sync/join` pose le mot de passe d'un salon libre, ou vérifie celui d'un salon protégé. `GET /api/sync/vaults` liste **uniquement les salons protégés** : un salon sans mot de passe garde le comportement historique, son nom servant de secret, et n'apparaît jamais. `/info` renvoyant `locked`, le client passe en erreur « Mot de passe requis » au lieu de boucler en reconnexion.

⚠️ **Un salon libre est revendicable par quiconque connaît son nom** : `/join` y pose alors un mot de passe et verrouille les autres appareils. Pour annuler : bouton « Retirer » du back-office `/admin` (`POST /admin/reset-password`, même origine exigée contre le CSRF de Basic Auth).

**Changement et blocage.** `POST /api/sync/password { vault, current, next }` remplace le mot de passe, purge le cache des secrets vérifiés et coupe les flux ouverts du salon : les appareils restés sur l'ancien relisent `locked` sur `/info` et s'arrêtent. `checkVaultPassword` (`sync-backend.mjs`) bloque 15 min après 10 échecs par salon et par adresse ; un secret déjà en cache passe toujours. Compteur en mémoire, par conteneur.

| Contrainte | Valeur |
|---|---|
| Debounce de poussée | 800 ms |
| Reconnexion | exponentielle, de 2 s à 30 s |
| Journal en attente | 500 opérations ou 2 Mo |

**Garde d'epoch.** Si le serveur annonce un epoch différent de celui connu, ce qui arrive quand son journal a été réinitialisé par un redéploiement, le curseur est remis à zéro pour forcer un rejeu complet.

⚠️ **Le journal en attente est borné.** Au-delà de 500 opérations ou 2 Mo, il est jeté et un réensemencement complet est programmé, silencieusement. Le serveur dédoublonne par identifiant d'opération, donc sur-pousser est inoffensif, mais sous-pousser perd des données. Écriture groupée sur 300 ms, sauf une suppression ou une page masquée : aussitôt.

**Op reçue refusée.** Après plusieurs essais, elle attend en IndexedDB (`refusedStore.ts`) et se rejoue ; si IndexedDB est muet (3 s) ou en erreur, elle attend en mémoire, la réception continue et le curseur persisté reste avant elle.

⚠️ **Même base créée à la main sur deux appareils** : un nom, deux ids. La fiche reçue se range sous l'id local, et repart sous l'id d'origine (`ORIGIN_TYPE_SQL`, table `setting`), le seul que l'autre appareil connaît.

La configuration vit entièrement en `localStorage`, jamais en IndexedDB, pour ne pas avoir à faire évoluer la version partagée avec le stockage des handles de coffre.

| Clé | Contenu |
|---|---|
| `supernote.onlineSync.config` | configuration active |
| `supernote.onlineSync.bindings` | liaison par coffre |
| `supernote.onlineSync.vaults` | registre des coffres cloud connus |
| `supernote.onlineSync.clientId` | identifiant d'appareil, filtre les échos |
| `supernote.onlineSync.awaitingBytes.<salon>` | ops de pièces jointes reçues avant leurs octets |
| `supernote.onlineSync.pendingUploads.<salon>` | octets de pièces jointes dont l'envoi a échoué |

## Gmail

Appels REST directs depuis le navigateur, token GIS mis en cache par couverture de scopes. Tout passe par `googleRequest` (`apps/web/src/lib/google-api.ts`, partagé avec l'agenda ; `gmailRequest` n'en est qu'un préfixe d'URL) : sur 401 le token est oublié (`forgetAccessToken`, jamais `clearAccessToken` qui révoque tout le consentement) et l'appel rejoué une fois ; au second échec, l'état « reconnexion requise » est levé (`gmailReconnectRequired()`, événement `GMAIL_AUTH_EVENT`) et plus rien ne retente seul. `reconnectGmail` doit partir d'un geste utilisateur, les popups GIS sont bloquées sinon. **Avant GIS**, `requestAccessToken` (`lib/google-drive.ts`, sauf `prompt: "consent"`) essaie `restoreServerToken` : si une autorisation serveur existe (voir « Nouveau mail en push »), `GET /api/push/google-token?vault=&email=` rend un jeton tiré du refresh token, mis en cache avec ses scopes réels et rafraîchi 5 min avant expiration ; échec ou 404 → pas de nouvel essai pendant 10 min. `lib/GoogleTokenRunner.tsx` (monté dans `RootLayout.tsx`) le déclenche au démarrage et au retour sur l'onglet : un rechargement ou un déploiement ne redemande plus de clic.

**Quota.** Depuis le 2026-05-01, un projet Google récent a droit à 6 000 unités par minute et par utilisateur, tous appareils, onglets et serveur de push cumulés (`threads.get` = 40, 120 en `format=full` ; `messages.get` = 20/60 ; `threads.list` = 10). Un ancien projet garde 15 000 et `threads.get` = 10. `lib/gmail-budget.ts` tient le débit en unités sur une minute glissante (`localStorage`, `supernote.gmailBudget`) : `spendGmail` fait attendre l'appel selon sa priorité, `user` jusqu'à 5 500, `sync` 4 000, `idle` 2 000 et seulement après 3 s sans appel. ⚠️ Toute nouvelle lecture de fond passe `"sync"` ou `"idle"` ; le défaut `"user"` est réservé à ce qu'un geste attend. Sur un 429, ou un 403 dont le message cite « quota » ou « rateLimit », `googleRequest` refuse sur place tous les appels de la même famille : 60 s, doublés à chaque refus rapproché (max 15 min). La garde vit dans `localStorage` (`supernote.googleQuotaBlock.<famille>`), partagée par les onglets et conservée au rechargement. `incrementalSync` ne lit que les fils encore en boîte : `listHistory` rejoue l'historique message par message, un fil archivé ailleurs n'est jamais relu, et un fil du miroir sorti de la boîte est retiré si `threads.list` confirme son absence (10 unités au lieu de 40 par fil). `fullSync` écrit chaque page dès sa lecture et ne pose le curseur que sur une passe complète ; un full sync tout-ou-rien qui échouait restait dû et se relançait à chaque tick, ce qui maintenait le quota saturé. `/mail` attend le worker avant `loadList`, sinon le repli « live » relisait une page entière de fils à chaque ouverture à froid.

**Miroir partagé par le salon.** Un appareil qui lit Gmail publie son miroir en entités `email_ai_cache` (voir [database.md](database.md)) ; les autres repartent du curseur reçu, donc un simple `history.list`. La version de chaque fil voyage aussi (`eac_thread_history_id`) : sans elle, l'appareil receveur relisait toute la boîte à sa réconciliation de 6 h. ⚠️ `OnlineSyncProvider` ne pousse les ops `eac_*` (miroir **et** cache IA) que si le salon a un mot de passe (`config.token`) : un salon libre se lit avec son seul nom. À réception, il émet `MAIL_MIRROR_RECEIVED_EVENT` (`lib/mail-mirror.ts`) et `/mail` relit le miroir local (`useMailList.rereadMirror`) sans appeler Gmail. `syncMailbox` attend d'abord que le salon soit rattrapé (`onlineSyncCaughtUp`, 15 s au plus) : partir de l'ancien curseur relirait des fils déjà en route. `incrementalSync` publie aussi le départ des fils archivés depuis l'appareil lui-même, sinon les autres adoptent son curseur sans jamais les voir partir. Oracle : `tests/e2e/09-mail-shared-mirror.spec.ts`.

**Mails hors de /mail.** `MailSyncRunner` (monté dans `RootLayout.tsx`) lance `syncMailbox` au démarrage, au retour sur l'app, à l'arrivée d'un jeton et toutes les 5 min, onglet masqué compris, puis précharge les 20 premiers corps si l'app est visible. Jamais sans jeton en cache. Il se tait quand `/mail` est visible, qui a sa propre cadence (2 min).

**Boîte tenue par le serveur, app fermée.** `apps/web/mail-mirror-backend.mjs`, appelé par `push-backend.mjs` : actif avec l'autorisation Gmail serveur (voir « Nouveau mail en push ») et un salon protégé. Il publie dans l'op-log les mêmes entités `email_ai_cache` qu'un appareil (`clientId` `server-mail`) ; ⚠️ tout changement de forme dans `mailSyncUpsert` se répercute dans `threadFields`. Deux passes : à chaque push Gmail (nouveaux messages et départs seulement) et toutes les 15 min (`full`, relit aussi les fils dont seuls les libellés ont bougé, le plus souvent déjà publiés par l'appareil qui trie). Débit : 25 fils par minute au plus ; pause de 5 min sur 403/429. Curseur propre (`push_mail_watch.mirrorhistoryid`), distinct du curseur partagé qu'un appareil peut avoir avancé sans avoir tout publié. Il n'amorce rien : sans `eac_<compte>___state` publié par un appareil, il ne fait rien, et sur un curseur expiré il laisse l'appareil réconcilier.

**Type système hérité.** `cooling_mark` (entités `cm_<ref>`, sans `.md`) n'est plus écrit ni lu, mais les coffres en contiennent et un appareil resté sur une ancienne version en synchronise encore. ⚠️ Garder sa déclaration dans `seed-default-types.ts` et ses exclusions (index de recherche, `INTERNAL_TYPES` de `RightPanel.tsx`) : sans elles, `sync.applyOps` le recrée comme une base de l'utilisateur.

Les écritures (triage, labels, étoile, lu) passent par l'outbox `mail_outbox` : échec réseau, jeton, 429 ou 5xx ne comptent pas comme tentative, un refus 4xx attend avec backoff. Pas de poll : la vidange part sur `MAIL_OUTBOX_EVENT` (`lib/mail-mirror.ts`), `online`, `visibilitychange`, la reconnexion et le vault prêt. `MailFollowupRunner`, monté dans toute l'app, porte aussi le réveil des reports et les relances.

## Projets Numérisk

Relais `apps/web/numerisk-backend.mjs` (`/api/numerisk/{config,token,revoke,call}`) vers `/mcp` et `/oauth` de Numérisk seulement : même origine, liste blanche d'outils, ni jeton ni contenu dans les journaux. Actif avec `NUMERISK_OAUTH_CLIENT_ID` (`NUMERISK_URL` ne sert qu'aux essais) ; sans lui, la fonction est invisible. Côté client, `src/lib/numerisk/` : `session.ts` (PKCE, jetons en `localStorage` seulement, rotation sous `navigator.locks`), `queries.ts` (dernier état gardé sur l'appareil ; exclu de l'invalidation globale de `lib/trpc/Provider.tsx`, car Numérisk compte 120 lectures par minute), `once.ts` (création et commentaire envoyés une seule fois : trace dans `supernote.numerisk.draft.sent.*`, verrou entre onglets, relecture jusqu'à 30 s avant tout renvoi, question posée si le titre existe déjà), `actions.ts` (déplacer, annuler, commenter). Se déconnecter efface tout `supernote.numerisk.*` sauf la configuration, brouillons compris.

Clients et Échanges (`clients.ts`, `client-links.ts`, colonne `components/mail/dossier/`) : pour deviner le client d'un mail, seule l'adresse de l'interlocuteur part (`chercher_client`), 400 ms après s'être posé dessus ; l'objet n'est jamais envoyé, et le relais le refuse. Une adresse grand public, automatique ou de diffusion (`mayAsk`) ne part jamais : la personne choisit le client. Le contenu d'un mail ne part que par `verser_mail`, après aperçu. Le client confirmé est un repère `mail_annotation` à part (`ma_thread_id` = `client-<fil>` ou `client-<adresse>`, champ `ma_client`) ; le choix fait pour un fil passe devant celui de l'interlocuteur, `id` vide = « aucun client ».

⚠️ Quotas : Numérisk compte 20 `/oauth/token` et 600 `/mcp` par minute et par IP, celle de notre serveur étant commune à tous. Le relais signe donc les jetons qu'il rend (HMAC, `SHARE_SECRET`) : un appel `/call` sans marque valable est refusé sans partir, et un inconnu n'entame que la part des nouvelles connexions (8 par minute), jamais celle des rafraîchissements.

 Le lien mail ↔ ticket est l'entité système `mail_ticket`, écrite par `mail.setTicketLink` ; délier pose `mt_off`.

## Google Agenda

Même mécanique de jeton que Gmail via `googleRequest`, état de reconnexion suivi par famille de scopes (`googleReconnectRequired("calendar")`). Scopes `calendar.events` et `calendar.calendarlist.readonly`. `lib/gcal.ts` parle à l'API v3 ; `lib/calendar-sync.ts` vide `cal_outbox` puis tire une fenêtre glissante J−60 → J+180 par agenda coché : complète une fois par jour, delta par `updatedMin` + `showDeleted` sinon. ⚠️ Pas de `syncToken` : Google l'interdit avec `timeMin`/`timeMax`. `CalendarRunner` (monté dans `RootLayout.tsx`) synchronise toutes les 5 min et au retour sur l'onglet, **seulement avec un jeton en cache** : sans jeton, `/agenda` affiche « Synchro en pause · Reprendre » (le clic est le geste qui autorise la popup GIS). Une demande de synchro pendant un tour en cours en relance un seul derrière lui. Les écritures passent `sendUpdates=all` (invités prévenus), sauf le glisser dans la grille (`sendUpdates: "none"` dans le payload de l'outbox).

**Blocs de tâche.** Planifier un todo, un email todo ou une tâche de note crée un événement Google dont `extendedProperties.private.supernoteRef` porte la référence de la tâche (`todo:<id>`, `mail:<threadId>`, `checklist:<noteId>:<djb2>`, voir `lib/agenda/task-ref.ts`). La propriété n'est envoyée qu'au POST : un PATCH fusionne les objets côté Google et la garde. Le lien voyage donc entre appareils par Google, et « planifié » se dérive des blocs à venir (`useScheduledBlocks`), sans rien stocker sur la tâche.

## Synchro dossier ↔ Google Drive

Un dossier du coffre lié à un dossier Drive (clic droit sur le dossier, ou Réglages → Google Drive), synchronisé dans les deux sens. Liaisons par appareil en `localStorage` (`supernote.driveSync.links`, clé par `vaultId`, `lib/drive-sync/links.ts`). Le réseau reste sur le thread principal : `lib/drive-sync/drive-api.ts` (tout via `googleRequest`, scope `drive` complet, famille de scopes `"drive"`), `engine.ts` (une passe : rapprochement par état, puis `id` de frontmatter, puis chemin + contenu ; conflit = note sœur « (conflit Drive …) » ; suppression = corbeille Drive), `DriveSyncRunner` (5 min, retour sur l'onglet, `ENTITY_CHANGE` sous un dossier lié). Comme l'agenda, rien sans jeton en cache : la liaison passe « en pause ». Côté worker, `drive-sync-routes.ts` lit le `.md` exact sur disque (hash SHA-256 stable, sinon écho) et écrit via `entities.*` pour que les hooks propagent au salon. Les Docs/Sheets/Slides du dossier lié sont reflétés en pointeurs `.gdoc`/`.gsheet`/`.gslides` (`driveSync.putPointer`, état `driveMd5 = "native"`), ouverts par `GDocViewer` ; « Nouveau Google Doc ici » passe par `lib/drive-sync/new-doc.ts`. Couvert par `tests/e2e/26-drive-sync.spec.ts` (Drive simulé).

Drives partagés : `request` ajoute `supportsAllDrives=true` à tout appel `files` (sinon 404 sur ces fichiers), mais pas à `drives.list`. Une liaison dans un Drive partagé porte `driveId`, et le listage y passe en `corpora=drive&driveId=…`. Le navigateur `components/settings/drive-sync/DriveFolderBrowser.tsx` part d'une racine virtuelle « Drive » qui propose Mon Drive, « Partagés avec moi » (`sharedWithMe = true`) et les Drives partagés. Aucune racine n'est choisissable, il faut un sous-dossier. `linkConflict` refuse une liaison qui chevauche une autre côté coffre (parent ou enfant) ou qui vise un dossier Drive déjà lié. Relier à nouveau un dossier déjà lié (« Changer le dossier Drive… » dans l'arbre, crayon dans les Réglages) remplace la liaison : `addLink` crée un nouvel id et efface l'état de l'ancien (`stateClearLink`), pour qu'une passe encore en cours sur l'ancienne liaison n'écrive jamais dans la nouvelle. `syncLinkNow` (popup Google dans le geste, puis passe immédiate) sert le bouton des Réglages et « Synchroniser maintenant » de l'arbre ; il attend `DRIVE_SYNC_DONE_EVENT`, émis par le runner à la fin de chaque passe (erreur ou « pause » comprises). ⚠️ `syncLink` commence par `assertFolderAlive` : un dossier lié supprimé, à la corbeille ou plus partagé donnerait un listage vide, et le moteur supprimerait alors toutes les notes locales intactes.

Gardes de sûreté du moteur :
- **Appareil en retard** : le runner ne lance aucune passe tant que `onlineSyncCaughtUp` (`OnlineSyncProvider.tsx`, `OnlineSyncClient.caughtUp`) n'a pas vu le coffre appliquer la tête du salon, demandée à `/api/sync/pull` (60 s max). Sinon la liaison affiche la raison : salon verrouillé, serveur injoignable, ou flux en retard, auquel cas le flux est rouvert s'il est muet depuis deux pings. Un flux SSE resté ouvert pendant la veille ne prouve pas le rattrapage. Une op refusée n'arrête pas la passe : `syncLink` reçoit ces entités (`onlineSyncRefused`) et n'y touche ni ici ni sur Drive (`report.held`). File des refus illisible : aucune passe, on ignore quelles notes sont périmées.
- **Changement pendant la passe** : `assertCurrent` lève `PassInterrupted` si le coffre a changé ou si le dossier lié a été renommé ; le runner relance sans afficher d'erreur.
- **Fichier disparu de Drive** : la note locale n'est supprimée que si le fichier est dans la corbeille Drive (`isTrashed`, qui lève sur réseau/quota/jeton pour garder l'état) ; déplacé hors de portée ou plus partagé, la note est gardée et la passe suivante la renvoie, ou adopte par son id la copie renvoyée par un autre appareil.
- **Dossier renommé ou déplacé** : `useRenameFolder` et `useMoveFolder` passent leur RPC à `followFolderRename`, qui suspend les liaisons touchées avant l'appel (`moving`, persisté), les recâble après, succès ou erreur, et ne contrôle les notes jamais envoyées que si la destination existait. ⚠️ Le RPC peut expirer alors que le worker termine : `driveSync.localFiles`/`localPointers` attendent le verrou `folders.rename`. Vérification reprise par le runner après un rechargement. Sur un autre appareil (renommage reçu par la synchro en ligne), le moteur retrouve le dossier via `driveSync.locate`, seulement si l'ancien ne contient plus aucun `.md` (les pointeurs, propres à chaque appareil, ne suivent pas le renommage), que le nouveau ne contient que des notes déjà synchronisées et que `linkConflict` passe ; sinon il lève sans rien supprimer. Le runner ne reporte `report.vaultFolder` que s'il diffère, pour ne pas écraser un renommage fait pendant la passe.
- **Note ou pointeur sorti du dossier** mais toujours dans le coffre : la copie Drive reste, figée. ⚠️ La mettre à la corbeille ferait supprimer la note par un autre appareil lié qui n'a pas encore reçu le déplacement (essayé puis retiré le 2026-12-01).
- **Google Doc renommé sur Drive** : nouveau pointeur posé avant de retirer l'ancien, sinon un échec entre les deux mettrait le vrai Doc à la corbeille à la passe suivante.
- **Frappe pendant la passe** : `applyRemote` et `deleteLocal` reçoivent `expectedHash` et refusent si le `.md` sur disque a changé depuis la lecture.
- **Envoi raté après écriture locale** : accord provisoire (`localHash` vide) juste après `applyRemote`, pour que la passe suivante renvoie la note au lieu de la réimporter en double.
- **Renommage côté Drive** (contenu identique) : le nom devient le titre (`applyRemote.title`) ; la copie de conflit est titrée « … (conflit Drive date) ».

## Partage par lien et co-édition

REST sur `/api/share/*` : propriétaire authentifié par l'en-tête `x-share-owner`, invité par un jeton `Bearer` signé en HMAC, obtenu par `POST /api/share/links/:slug/unlock`. Co-édition Yjs par WebSocket sur `/collab` (Hocuspocus 4.7.0 via `crossws`) ; la lecture seule y est imposée côté serveur, et un refus arrive au client avec une raison `gone`, `forbidden` ou `unavailable`. Détail, modèle et pièges dans [sharing.md](sharing.md).

## Titre d'une URL collée

`GET /api/unfurl?url=` → `{ title }` (`apps/web/unfurl.mjs`). Coller une URL seule dans une note insère d'abord le lien nu, puis `pasteLinkTitle.ts` (éditeur, prop `resolveLinkTitle`) remplace son texte par le titre distant. Le serveur fait une requête sortante pour un visiteur anonyme : tout le fichier est une garde SSRF. http/https et ports 80/443 seulement, nom résolu côté serveur avec **toutes** les adresses publiques (`isPublicAddress`), connexion forcée sur l'IP validée contre le DNS-rebinding, 3 redirections revalidées, 5 s, 200 Ko de `text/html` au plus, 30 requêtes par minute et par adresse. Le corps distant n'est jamais renvoyé. En e2e (namespace sans réseau), la route est mockée par `page.route`.

## Montages de coffres

Un coffre peut en monter d'autres comme sous-dossiers. `MountSyncManager` tient un client de synchronisation par montage. La provenance d'une entité montée est portée par la colonne `entity.sourceVaultId`.

## Côté serveur

`/api/unfurl` est toujours monté, sans état ni base. `apps/web/server.mjs` ne monte `/api/sync/*` que si `DATABASE_URL` est défini, et ne charge `better-sqlite3` qu'à ce moment. Sans cette variable, le déploiement garde sa garantie de zéro dépendance à l'exécution.

En développement, un middleware de `vite.config.ts` monte le même backend, à la même condition.

**Back-office.** `GET /admin`, servi par `sync-backend.mjs`, rend une page HTML qui liste tous les espaces à partir de l'op-log groupé par `vault` (`store.listVaults()`), salons libres compris. Le nom d'un salon libre étant son secret, `/admin` garde un Basic Auth dédié sur `ADMIN_TOKEN`, et `public/sw.js` exclut `/admin` et `/api/*` pour que ces listes n'atterrissent jamais en Cache Storage.

**Authentification par salon.** `vaultAuthed()` garde pull, push et stream : `SYNC_TOKEN` accepté s'il est défini, sinon vérification `scrypt` du mot de passe stocké en table de méta sous `pw:<nom>` (voir [database.md](database.md)), avec un cache mémoire des vérifications réussies.

**Notifications push.** `push-backend.mjs` est monté si la synchro l'est **et** que `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` et `VAPID_SUBJECT` sont définis. Il charge `web-push` paresseusement. Routes `GET /api/push/key`, `POST /api/push/subscribe|unsubscribe`, `PUT /api/push/schedule`, `GET /api/push/google-token`, `GET /api/push/mail-grant`, `GET /api/push/devices`. Elles passent par `vaultAuthed` puis `vaultProtected` : un salon sans mot de passe est refusé, car son nom suffirait à t'envoyer des notifications. Exceptions : `key`, et les routes que l'appareil appelle lui-même, souvent depuis le SW qui n'a pas le mot de passe. Pour celles-ci, **l'endpoint de l'abonnement fait foi** (inconnu → 404) : `unsubscribe`, `POST /api/push/test` (un vrai push vers ce seul abonnement, statut FCM renvoyé), `PUT /api/push/prefs`, `POST /api/push/later` et `POST /api/push/archive`.

**Préférences par appareil.** Elles sont stockées sur l'abonnement (`push_subscription.prefs`, JSON), et le serveur décide pour chaque abonnement :
- `mail` vaut `people`, `all` ou `off` ;
- quatre interrupteurs : `reminder`, `event`, `habit` et `followup` (ce dernier couvre aussi `snooze`) ;
- `quiet` décrit les heures calmes, `tz` est le fuseau IANA de l'appareil.

Une valeur absente ou illisible vaut `DEFAULT_PREFS` : personnes seulement, tout actif, calme de 22:00 à 07:30, `Europe/Paris`. Une catégorie coupée ne part pas vers cet abonnement. En heures calmes, la charge porte `silent: true` : rien n'est retenu, la notif arrive sans son. Côté page, la copie vit dans `localStorage` (`supernote.push.devicePrefs`, `lib/push/push-client.ts`). Elle est renvoyée à chaque `registerOnServer`, c'est-à-dire à chaque ouverture, avec l'URL du serveur copiée dans la clé SW `pushServer`. Réglages → Notifications montre « Sur cet appareil » et « Appareils » (tester, dernière livraison `lastokat`, retirer). Chaque appareil abonné calcule ses échéances à 7 jours et les envoie (`lib/push/PushScheduleRunner.tsx`, route worker `push.upcoming`, relances et reports de `loadFollowups` et `loadSnoozed`). Deux régimes de remplacement :

- catégories partagées (`reminder`, `event`, `habit`) : le dernier envoi remplace tout le salon ;
- catégories locales (`followup`, `snooze`) : remplacement par appareil. Une ligne annulée ou déplacée dans le coffre, ou prise en charge par le serveur, ne part pas (`supersededReturn`).

Le serveur trie chaque catégorie par `fireAt` avant de la plafonner à 200 lignes : ce sont donc les échéances les plus lointaines qui tombent. Les rappels d'habitude (`habit:<id>`, plusieurs `fireAt` par clé) sont calculés côté client en heure locale par `reminderSlots` (`lib/habits/habitData.ts`). Un jour dont la période est déjà tenue n'a aucun créneau. Le SW ajoute l'action « Fait », qui rouvre `/habits?habit=<id>&done=1` ; la page applique alors un seul check-in.

Un planificateur de 30 s réserve les échéances dues par `UPDATE … RETURNING` et pousse vers les abonnements du salon dont la catégorie est active. `public/sw.js` affiche **toujours** la notification (Safari révoque la permission d'un push silencieux) et la relaie en plus au tiroir si une fenêtre est visible (`PUSH_RECEIVED`). Le SW déduit les actions de la catégorie du tag (Android en montre 2 au plus) :
- `reminder` et `habit` : « Fait » et « Dans 1 h ». Pour un rappel, « Fait » ouvre `/todos?edit=<id>&done=1` et la page coche le todo une fois.
- `event` : « Rejoindre » s'il y a une visio, et « Dans 5 min ».
- `followup` et `snooze` : « Dans 3 h ».
- mail : « Archiver » et « Dans 3 h ».

« Dans X » appelle `POST /api/push/later`, qui insère une ligne de catégorie `later` (clé `later:<clé d'origine>`). Seule la catégorie `later` est créée par le serveur : aucun appareil ne la remplace, et elle n'est livrée qu'aux abonnements du même `deviceid`.

**Mails reportés et relances.** L'échéance est une entité synchronisée `mail_return` (`mrt_<nature>_<compte>_<fil>`, `lib/mail-returns.ts`, route `mail.setReturn`) ; le localStorage n'est que la file d'attente vers le coffre, et le seul stockage sans coffre. À chaque tour, `returnMails` (`push-backend.mjs`) lit ces entités dans l'op-log (`mailReturns`, index partiel sur `mrt_`) et, si le salon a prouvé qu'il possède le compte et que l'accès Gmail serveur existe (`returnsMail`), relit le fil, remet `INBOX`, publie la suppression de l'entité puis notifie. L'entité reste tant que Gmail refuse : essais espacés jusqu'à 15 min, jamais d'abandon. Un fil supprimé, à la corbeille, ou une relance qui a reçu une réponse sont retirés sans retour. Un report dont une réponse a déjà ramené le fil est retiré aussi. Sans accès serveur, `MailFollowupRunner` fait le même travail app visible, après rattrapage de la synchro. `GET /api/push/mail-grant?email=` dit à l'écran lequel des deux s'applique (`MailReturnNote`). ⚠️ `mailReturns` ne lit que les salons à compte prouvé, 1000 échéances et 20 000 caractères au plus : sans ces bornes, n'importe quel salon libre remplit la mémoire du serveur. La preuve (`push_mail_watch`) et les abonnements push tombent quand un salon perd son mot de passe ou est revendiqué (`OWNER_TABLES`, `sync-store.mjs`). La compaction garde pour toute entité le gagnant des appareils (`updatedAt`, sinon `ts`) ; hors échéances (`mrt_`), elle garde aussi la dernière op arrivée. Une échéance venue d'un salon monté se modifie dans ce salon (`sourceVaultId`). ⚠️ Un fil encore en boîte à l'échéance est revérifié 2 min plus tard : l'appareil revenu en ligne n'a peut-être pas vidé son retrait d'`INBOX`. L'envoi programmé, lui, reste sur l'appareil : le contenu des messages n'est pas confié au serveur.

**Nouveau mail en push.** Actif seulement si `GMAIL_PUBSUB_TOPIC` et `GMAIL_PUSH_SECRET` sont définis (`GET /api/push/key` renvoie alors `gmailTopic`). Chaîne : la page renouvelle toutes les 24 h un `users.watch` Gmail sur `INBOX` (`lib/mail-push-watch.ts`, appelé par `PushScheduleRunner`, jamais d'acquisition de jeton hors geste), puis `POST /api/push/mail-watch` prouve la propriété de l'adresse par un `getProfile` avec le jeton de l'utilisateur, jeton ni stocké ni journalisé. Google Pub/Sub appelle `POST /api/push/gmail?key=<secret>` (clé en temps constant, 204 immédiat), le serveur coalesce 30 s par adresse puis diffuse vers tous les salons liés. Deux régimes. **Autorisation serveur** (`GOOGLE_CLIENT_SECRET` + `GOOGLE_TOKEN_KEY`, `GET /api/push/key` renvoie `mailGrant: true`) : Réglages → Notifications → « Autoriser » demande un code GIS `initCodeClient` en popup (`requestOfflineCode` dans `lib/google-drive.ts`, `grantMailAccess` dans `lib/mail-push-watch.ts`), `POST /api/push/mail-grant` l'échange (`redirect_uri=postmessage`) contre un refresh token chiffré AES-256-GCM dans `push_mail_grant` (409 si Google n'en renvoie pas). Le serveur lit alors `history.list` (`messageAdded` + `labelRemoved`, sans filtre `labelId`) depuis son propre `lasthistoryid`, et renouvelle lui-même `users.watch` toutes les 24 h ; `invalid_grant` supprime l'autorisation.

- **Tri.** `classifyMail` classe chaque ajout encore `INBOX` + `UNREAD` en `self`, `auto` ou `person`, à partir des en-têtes et des catégories Gmail, sans appel supplémentaire. Les collègues du domaine surveillé restent toujours `person`.
- **État récent.** Il tient en mémoire, `recentMail` par adresse, et dure 6 h. Un seul conteneur web suffit, sinon il faudrait le passer en base.
- **Charge envoyée, par abonnement.** `recent` est l'état entier (5 au plus, filtré par `prefs.mail`) ; `items` ne garde que les nouveaux, pour les SW d'avant la refonte ; `close` liste les fils lus ou archivés ailleurs **que cet abonnement avait reçus** ; s'y ajoutent `badge` et `silent`. TTL 6 h et topic par adresse : un push remplacé ne perd rien.
- **Rien ne part** sans nouveauté ni fermeture.
- **Archivage serveur.** `POST /api/push/archive` n'archive qu'un fil notifié à cet endpoint depuis moins de 6 h. Le même refresh token sert `GET /api/push/google-token` (404 si l'adresse n'a pas de grant ou n'est pas liée au salon dans `push_mail_watch`, lien posé seulement après preuve de possession). Le SW montre une notif par fil (tag `mail:<threadId>`). Il ne remontre jamais un `messageId` déjà vu, gardé en kv `mailSeen` (200 au plus). Une seule vibration par push. `close` referme les notifs ; un push sans rien de neuf est affiché silencieux puis refermé. **Sinon** le push part `{ kind: "mail", historyId }` **sans contenu** et le SW enrichit lui-même : jeton Gmail valide dans IndexedDB → `history.list` + métadonnées → expéditeur, objet, actions Archiver/Lu exécutées en fond ; sinon « Du nouveau dans ta boîte » et `/mail?thread=…&action=archive|read`, que la page rejoue par l'outbox.

⚠️ **Le watch notifie tout changement de l'INBOX, lectures et archivages compris.** Avec l'autorisation serveur, ces changements ne servent qu'à `close` et ne réveillent plus le téléphone. Sans elle, seul le SW avec un jeton frais sait filtrer les vrais ajouts. Jeton expiré : notification générique, parfois à tort.

**Pont page ↔ SW.** Base IndexedDB **dédiée** `supernote-sw` (v1, store `kv`, `lib/sw-kv.ts`), jamais celle des handles de coffre : `gmailToken` (recopié par `google-drive.ts` quand il couvre `gmail.modify`, effacé sur oubli ou révocation), `mailHistoryId` (écrit en fin de `syncMailbox`), `badgeCount` (badge d'icône, `setAppBadge`).

Voir aussi : [architecture.md](architecture.md), [database.md](database.md).
