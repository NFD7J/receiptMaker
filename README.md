# Générateur de factures

Outil de création de factures conformes à la réglementation française.
Site statique : aucune dépendance, aucune compilation, aucun serveur requis.

## Utilisation

Ouvrez `index.html` dans un navigateur. C'est tout.

Pour y accéder depuis le réseau local, copiez le dossier dans `htdocs` et
servez-le via XAMPP.

Les données saisies **ne quittent jamais le poste** : aucun appel réseau n'est
effectué. Les informations de votre entreprise sont mémorisées dans le
navigateur (`localStorage`) pour éviter de les ressaisir à chaque facture.

## Fonctionnement

- **Aperçu en direct** : la facture au format A4 se met à jour à chaque frappe.
- **Télécharger le PDF** : génère et télécharge directement
  `facture-<numéro>.pdf`. Le PDF est **vectoriel** — le texte reste
  sélectionnable et cherchable, et le fichier pèse une dizaine de kilo-octets.
  La pagination est automatique pour les factures longues.
- **Imprimer** : passe par la boîte d'impression du navigateur, utile pour
  imprimer sur papier. Le formulaire est masqué à l'impression.
- **Exporter / Importer** : sauvegarde d'une facture en `.json`, pour la
  rouvrir, la dupliquer ou l'archiver.
- **Contrôle de conformité** : un encadré liste en permanence les mentions
  obligatoires manquantes.

## Mentions légales couvertes

**Émetteur** — dénomination, forme juridique, capital social, adresse du siège,
adresse de facturation distincte, SIREN/SIRET, RCS ou Répertoire des métiers
avec la ville du greffe, dispense d'immatriculation, code APE/NAF, numéro de TVA
intracommunautaire. La mention « EI » est ajoutée automatiquement au nom d'un
entrepreneur individuel (obligation en vigueur depuis 2022).

**Client** — nom ou dénomination, adresse de facturation, adresse de livraison
distincte, SIRET, numéro de TVA intracommunautaire, numéro de bon de commande.

**Facture** — numéro en séquence chronologique continue, date d'émission, date
de la vente ou de fin de prestation, date d'échéance, objet.

**Lignes** — désignation, quantité, unité, prix unitaire HT, taux de TVA par
ligne, remise par ligne, remise globale, acompte déjà versé.

**Totaux** — total HT, ventilation de la TVA par taux, total TTC, net à payer.

**Règlement** — échéance, moyen de paiement, IBAN/BIC, conditions d'escompte
(mention obligatoire même à « néant »), pénalités de retard, indemnité
forfaitaire de recouvrement de 40 € (art. D441-5 du code de commerce).

**Régimes de TVA** — régime normal, franchise en base (art. 293 B du CGI),
autoliquidation (art. 283-2), livraison intracommunautaire exonérée
(art. 262 ter I), exportation hors UE (art. 262 I). Le choix du régime neutralise
la TVA et fait apparaître la mention légale correspondante.

**Mentions complémentaires** — assurance professionnelle (obligatoire pour les
artisans du bâtiment), appartenance à une association agréée, notes libres.

## Précisions sur les calculs

Les montants sont calculés en **centimes entiers**. Additionner des flottants
sur des euros finit toujours par produire un écart d'un centime entre le total
TTC et la somme des lignes.

La TVA est calculée **sur la base totale de chaque taux**, et non ligne à ligne :
additionner des montants de TVA déjà arrondis dérive de quelques centimes sur
une facture longue.

Les champs décimaux acceptent indifféremment le point et la virgule.

## Limites

Cet outil **ne tient pas la numérotation à votre place**. Le numéro de facture
est saisi manuellement ; la continuité chronologique de la séquence, exigée par
l'administration, reste sous votre responsabilité.

Il **n'archive rien** : chaque facture doit être exportée ou imprimée en PDF puis
conservée par vos soins (obligation de conservation de 10 ans).

Le contrôle de conformité vérifie la **présence** des mentions, pas leur
exactitude : il ne valide ni un SIRET, ni un numéro de TVA, ni un IBAN.

Cet outil ne remplace pas l'avis d'un expert-comptable, en particulier sur le
choix du régime de TVA applicable.

## Structure

```
index.html   formulaire et aperçu
styles.css   interface, rendu A4, feuille d'impression
app.js       calculs, contrôles de conformité, aperçu HTML, persistance
pdf.js       mise en page du PDF téléchargeable
vendor/      jsPDF 4.2.1 (MIT), embarqué pour rester utilisable hors ligne
```

Le PDF a sa propre mise en page, mais **pas ses propres calculs** : `pdf.js`
consomme les mêmes `donnees` et `totaux` que l'aperçu, ainsi que les fonctions
partagées `euros`, `pourcent`, `dateFr`, `nomEmetteur`,
`mentionsLegalesEmetteur` et `lignesConditions`. Un montant ne peut donc pas
diverger entre l'écran et le fichier téléchargé.

Une exception à surveiller : le bloc « Conditions de règlement » existe en deux
versions, l'une en HTML dans `rendreApercu`, l'autre en texte brut dans
`lignesConditions` pour le PDF. Toute condition ajoutée à l'une doit l'être à
l'autre.
