import immoweb from './immoweb.js';
import immovlan from './immovlan.js';
import zimmo from './zimmo.js';
import deuxememain from './deuxememain.js';
import notaire from './notaire.js';

export const SOURCES = [immoweb, immovlan, zimmo, deuxememain, notaire];

// Sources ajoutées après coup : actives pour tout le monde (pas encore de case à cocher dans l'app).
export const ALWAYS_ON = ['notaire'];
