# Plateforme Bijoux — Grand Marché de Garoua (MVP)

Application web e-commerce minimaliste conçue pour un vendeur de bijoux au **Grand Marché de Garoua** (redirection depuis WhatsApp, catalogue avec prix transparents et stock en plusieurs exemplaires, réservation en ligne sans paiement d’avance valable **48 h** avec remise en stock automatique, retrait et paiement en boutique).

## Prérequis
- Node.js **>= 24.0.0** (aucune dépendance externe requise — utilise `node:http`, `node:sqlite` et `node:test`).

## Démarrage rapide

```bash
# 1. (Optionnel) Charger des bijoux d’exemple (500 à 420 000 FCFA)
npm run seed

# 2. Démarrer la plateforme
npm start
```

- **Boutique client (mobile-first) :** `http://127.0.0.1:3000/`
- **Espace vendeur (téléphone & ordinateur) :** `http://127.0.0.1:3000/vendeur`
  - Identifiant par défaut : `vendeur`
  - Mot de passe par défaut : `garoua2026` *(modifiables via `SELLER_USERNAME`, `SELLER_PASSWORD` et `SESSION_SECRET`)*

## Tests

```bash
npm test
```
