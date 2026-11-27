'use strict';

const { loadConfig } = require('./config');
const { openDatabase, createProduct, listProducts } = require('./db');

const SAMPLE_PRODUCTS = [
  {
    name: 'Boucles simples (exemple)',
    type: 'Boucles d’oreilles',
    occasion: 'Femme',
    price: 1500,
    stock_qty: 10,
    description: 'Modèle léger pour le quotidien, disponible en plusieurs exemplaires au Grand Marché de Garoua.'
  },
  {
    name: 'Collier médaillon (exemple)',
    type: 'Colliers',
    occasion: 'Femme',
    price: 8500,
    stock_qty: 6,
    description: 'Collier avec pendentif discret, plusieurs exemplaires disponibles pour retrait en boutique.'
  },
  {
    name: 'Bague anneau classique (exemple)',
    type: 'Bagues',
    occasion: 'Homme',
    price: 25000,
    stock_qty: 5,
    description: 'Finition sobre et résistante, essayage possible lors du retrait au Grand Marché de Garoua.'
  },
  {
    name: 'Bracelet maillons (exemple)',
    type: 'Bracelets',
    occasion: 'Cadeau',
    price: 75000,
    stock_qty: 4,
    description: 'Idéal pour offrir, vérification et paiement sur place au retrait.'
  },
  {
    name: 'Bague pierre cérémonie (exemple)',
    type: 'Bagues',
    occasion: 'Mariage / Cérémonie',
    price: 180000,
    stock_qty: 2,
    description: 'Modèle habillé à contrôler directement en boutique avant paiement.'
  },
  {
    name: 'Parure complète prestige (exemple)',
    type: 'Parures',
    occasion: 'Mariage / Cérémonie',
    price: 420000,
    stock_qty: 2,
    description: 'Ensemble complet pour cérémonie et mariage, réservable 48 h avant retrait.'
  }
];

function runSeed() {
  const config = loadConfig();
  const db = openDatabase(config.dbPath);
  const existing = listProducts(db);
  if (existing.length > 0) {
    console.log(`Catalogue déjà peuplé (${existing.length} article(s)). Aucun doublon ajouté.`);
    db.close();
    return;
  }
  for (const item of SAMPLE_PRODUCTS) {
    createProduct(db, item);
  }
  console.log(`${SAMPLE_PRODUCTS.length} bijoux d’exemple ajoutés dans ${config.dbPath}.`);
  db.close();
}

runSeed();
