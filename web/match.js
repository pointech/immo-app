// Utilisé par la recherche horaire ET par l'application (pour masquer tout de suite les biens hors critères).
// Vérifie si une annonce correspond aux critères d'un utilisateur.
export function matches(listing, prefs) {
  // Annonce d'une agence : on garde si l'agence est cochée. Type et prix ne filtrent que s'ils sont connus.
  if (listing.source === 'agence') {
    if (!prefs.agencies?.includes(listing.agency_id)) return false;
    // Les grandes agences (Dewaele, ERA…) publient toute la Belgique sur une seule page :
    // si la commune du bien est connue, elle doit être dans vos zones.
    if (listing.postal_code && !inRegion(listing, prefs)) return false;
    if (listing.property_type !== 'other' && prefs.property_types?.length && !prefs.property_types.includes(listing.property_type)) return false;
    if (listing.price != null) {
      if (prefs.price_min != null && listing.price < prefs.price_min) return false;
      if (prefs.price_max != null && listing.price > prefs.price_max) return false;
    }
    return true;
  }
  if (prefs.sources?.length && !prefs.sources.includes(listing.source) && listing.source !== 'notaire') return false;

  if (prefs.property_types?.length && !prefs.property_types.includes(listing.property_type)) return false;

  if (!inRegion(listing, prefs)) return false;

  if (listing.price != null) {
    if (prefs.price_min != null && listing.price < prefs.price_min) return false;
    if (prefs.price_max != null && listing.price > prefs.price_max) return false;
  }
  return true;
}

function inRegion(listing, prefs) {
  if (!prefs.regions?.length && !prefs.postal_codes?.length) return true;
  const inProvince = listing.province && prefs.regions?.includes(listing.province);
  const inPostal = listing.postal_code && prefs.postal_codes?.includes(String(listing.postal_code));
  return Boolean(inProvince || inPostal);
}
