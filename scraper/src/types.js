// Types de biens proposés dans l'application.
export const PROPERTY_TYPES = {
  house: 'Maison',
  apartment: 'Appartement',
  land: 'Terrain',
  investment: 'Immeuble de rapport',
  commercial: 'Commerce / bureau / industrie',
  garage: 'Garage / parking',
  other: 'Autre',
};

const RULES = [
  ['investment', /apartment[_ ]?block|mixed[_ ]?use|immeuble|rapport|opbrengst|appartementsgebouw|meergezins|building/],
  ['garage', /garage|parking|box|staanplaats/],
  ['land', /\bland\b|terrain|grond|bouwgrond|perceel/],
  ['commercial', /office|commercial|industr|business|bureau|commerce|horeca|entrepot|warehouse|magasin|winkel|kantoor|handel|local/],
  ['apartment', /apart|appart|studio|duplex|triplex|penthouse|loft|flat|kot|rez|ground[_ ]?floor|service[_ ]?flat/],
  ['house', /house|maison|villa|bungalow|chalet|fermette|ferme|farm|mansion|cottage|castle|chateau|manoir|huis|woning|hoeve|herenhuis|kasteel|exceptional/],
];

export function normalizePropertyType(...hints) {
  const text = hints.filter(Boolean).join(' ').toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  for (const [type, re] of RULES) if (re.test(text)) return type;
  return 'other';
}
