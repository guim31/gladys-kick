# Kick

## Présentation

Cette intégration suit les chaînes [Kick](https://kick.com) de votre choix : le streamer est-il en direct, combien de spectateurs, quelle catégorie, le titre du direct et son heure de début. Chaque chaîne devient un appareil Gladys, des scènes peuvent se lancer quand un direct commence, se termine ou change de catégorie, et un widget de tableau de bord liste les chaînes avec la vignette du direct.

Elle utilise l'API publique officielle de Kick (lecture seule, données publiques). Aucun compte Kick n'est lié.

Développée sans application Kick réelle : les tests tournent contre une API simulée qui suit la documentation officielle. Vos retours sont les bienvenus.

## Prérequis

- Gladys 5.3.0 ou plus récent.
- Un compte Kick avec la double authentification activée (Kick l'exige pour ouvrir les paramètres développeur).
- Une application Kick : sur kick.com, **Paramètres → Développeur → Créer une application**. N'importe quel nom, n'importe quelle URL de redirection (par exemple `http://localhost`), aucun scope. Gardez son **Client ID** et son **Client Secret**.

## Configuration

| Champ                              | Description                                                                                                               |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Client ID                          | Client ID de votre application Kick.                                                                                      |
| Client Secret                      | Client Secret de votre application Kick (stocké comme secret).                                                            |
| Chaînes                            | Chaînes à suivre, séparées par des virgules : noms (`xqc`), `@noms` ou liens `kick.com`. 50 au plus.                      |
| Intervalle de rafraîchissement (s) | Fréquence de lecture de Kick, de 120 s (par défaut) à 3600 s.                                                             |
| Langue des noms de fonctionnalités | Langue des noms de fonctionnalités et de l'heure de début du direct (français par défaut). Figée à l'ajout d'un appareil. |

Enregistrez, puis cliquez sur **Tester la connexion** : le message indique combien de chaînes sont suivies et en direct, et nomme les chaînes que Kick ne connaît pas. Ouvrez ensuite l'onglet **Découverte** et ajoutez les chaînes voulues comme appareils.

## Appareils

Un appareil par chaîne, nommé « Kick <chaîne> », toutes les fonctionnalités en lecture seule :

| Fonctionnalité   | Type         | Valeur                                                             |
| ---------------- | ------------ | ------------------------------------------------------------------ |
| En direct        | marche/arrêt | 1 pendant le direct                                                |
| Spectateurs      | compteur     | nombre de spectateurs, 0 hors direct                               |
| En direct depuis | durée (min)  | minutes depuis le début du direct, 0 hors direct                   |
| Titre du direct  | texte        | titre du direct en cours (ou du dernier)                           |
| Catégorie        | texte        | catégorie du direct en cours (ou du dernier)                       |
| Début du direct  | texte        | début du direct en cours (ou du dernier), dans le fuseau de Gladys |

Hors direct, le titre, la catégorie et le début du dernier direct restent affichés. Un appareil suit sa chaîne même si le streamer change le nom de sa chaîne.

## Widget

Le widget **Chaînes Kick** affiche combien de chaînes sont en direct et une ligne par chaîne : vignette du direct (ou photo de profil hors direct), badge EN DIRECT, catégorie et spectateurs. Un appui ouvre le titre du direct et un lien vers la chaîne. Un bouton **Rafraîchir** lit Kick tout de suite.

Réglages : chaînes affichées (toutes si vide), seulement les chaînes en direct, afficher le compteur en direct, afficher les vignettes, afficher le bouton Rafraîchir. Une chaîne ajoutée dans Gladys apparaît sous le nom qui lui a été donné. Huit chaînes sont listées au plus, les autres sont comptées sous la liste.

## Déclencheurs de scène

| Déclencheur            | Quand                                            | Filtres                    | Variables                                     |
| ---------------------- | ------------------------------------------------ | -------------------------- | --------------------------------------------- |
| Direct Kick commencé   | une chaîne suivie passe en direct                | chaîne, catégorie          | chaîne, titre du direct, catégorie, lien      |
| Direct Kick terminé    | une chaîne suivie arrête son direct              | chaîne                     | chaîne, durée du direct (min)                 |
| Catégorie Kick changée | une chaîne en direct passe à une autre catégorie | chaîne, nouvelle catégorie | chaîne, nouvelle et ancienne catégorie, titre |

Le filtre de catégorie compare le nom exact affiché sur Kick (par exemple `Just Chatting`). Un direct déjà en cours au démarrage de l'intégration ne déclenche pas « Direct commencé » ; un direct commencé pendant que Gladys était éteint, si, à la première lecture.

## Actions de scène

- **Vérifier une chaîne Kick** : n'importe quelle chaîne publique (suivie ou non) est-elle en direct ? Sorties : en direct, chaîne, spectateurs, titre du direct, catégorie, en direct depuis (min). Une chaîne inconnue fait échouer l'action.
- **Rafraîchir les chaînes Kick** : lit les chaînes suivies tout de suite, pour que les actions suivantes de la scène voient des valeurs fraîches. Sortie : nombre de chaînes en direct.

## Action de configuration

**Tester la connexion** vérifie le Client ID et le Client Secret, lit les chaînes suivies et répond en vert. Une clé refusée, un Kick injoignable, aucune chaîne ou un nom de chaîne inconnu s'affichent en rouge.

## Rafraîchissement et limites de Kick

Chaque rafraîchissement envoie une seule requête à `/public/v1/channels` pour toutes les chaînes suivies (50 au plus). Kick ne publie pas de quota de requêtes ; les deux minutes par défaut restent loin de toute limite raisonnable. Si Kick répond « trop de requêtes » (429), l'intégration attend le délai indiqué par Kick (cinq minutes par défaut) avant de relire, et l'indique dans l'écran de configuration. Le jeton d'application est renouvelé automatiquement. Un direct est déclaré terminé après deux lectures de suite sans lui : « Direct terminé » arrive donc un ou deux intervalles après la fin réelle.

L'usage de l'API est soumis aux conditions développeur de Kick.

## Dépannage

- **« Kick a refusé le Client ID ou le Client Secret »** : recopiez-les depuis Paramètres → Développeur ; un secret régénéré remplace l'ancien.
- **« Introuvable sur Kick »** : vérifiez le nom de la chaîne dans l'adresse de sa page (`kick.com/<nom>`).
- **« Kick limite les requêtes »** : attendez quelques minutes, et augmentez l'intervalle si cela se répète.
- **Pas de valeur sur un nouvel appareil** : les valeurs arrivent dès l'ajout de l'appareil, puis à chaque rafraîchissement.

## Limites

- Données publiques seulement : ni chat, ni abonnés, ni événements.
- 50 chaînes au plus.
- Un direct qui commence et finit entre deux rafraîchissements n'est pas vu.
- Kick ne donne pas d'identifiant de direct : deux directs se distinguent par leur heure de début.
- Projet non affilié à Kick ni approuvé par Kick.
