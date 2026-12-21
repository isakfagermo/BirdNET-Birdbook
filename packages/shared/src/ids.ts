/**
 * Stable species identifiers.
 *
 * Species are identified internally by a URL-safe slug derived from the
 * scientific name (e.g. "Parus major" -> "parus-major"). Translated common
 * names are never used as identifiers.
 */
export function speciesIdFromScientificName(scientificName: string): string {
  return scientificName
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 96);
}

/** Validation pattern for species ids received from clients. */
export const SPECIES_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,94}[a-z0-9])?$/;

/** Validation pattern for detection ids received from clients (BirdNET-Go uses numeric ids). */
export const DETECTION_ID_PATTERN = /^[0-9]{1,18}$/;
