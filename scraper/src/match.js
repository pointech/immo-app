// Vérifie si une annonce correspond aux critères d'un utilisateur.
export function matches(listing, prefs) {
  // Annonce d'une agence : on garde si l'agence est cochée. Type et prix ne filtrent que s'ils sont connus.
  if (listing.source === 'agence') {
    if (!prefs.agencies?.includes(listing.agency_id)) return false;
    if (listing.property_type !== 'other' && prefs.property_types?.length && !prefs.property_types.includes(listing.property_type)) return false;
    if (listing.price != null) {
      if (prefs.price_min != null && listing.price < prefs.price_min) return false;
      if (prefs.price_max != null && listing.price > prefs.price_max) return false;
    }
    return true;
  }
  if (prefs.sources?.length && !prefs.sources.includes(listing.source) && listing.source !== 'notaire') return false;

  if (prefs.property_types?.length && !prefs.property_types.includes(listing.property_type)) return false;

  const hasRegion = prefs.regions?.length || prefs.postal_codes?.length;
  if (hasRegion) {
    const inProvince = listing.province && prefs.regions?.includes(listing.province);
    const inPostal = listing.postal_code && prefs.postal_codes?.includes(String(listing.postal_code));
    if (!inProvince && !inPostal) return false;
  }

  if (listing.price != null) {
    if (prefs.price_min != null && listing.price < prefs.price_min) return false;
    if (prefs.price_max != null && listing.price > prefs.price_max) return false;
  }
  return true;
}
