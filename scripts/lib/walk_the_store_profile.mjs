/**
 * Walk the Store form-specific profile & defaults.
 * Keeps all Walk the Store naming rules separate from the generic DynamicFormEngine.
 */

export const WALK_THE_STORE_MODULE_PATH = 'Operations > Walk the Store';

export const WALK_THE_STORE_DEFAULT_PHOTO_MODE = 'gallery';

export const WALK_THE_STORE_VERIFY_HINTS = ['NWP Support2', 'Beechnut Qmart'];

/**
 * Resolves section titles unique to Walk the Store when a section header has scrolled off-screen.
 */
export function resolveWalkTheStoreSectionTitle(sec) {
  const totalLine = sec.labelLines.find(l => /TOTAL\s*\(/i.test(l));
  if (totalLine) {
    return totalLine.replace(/\s*TOTAL\s*\(.*$/i, '').trim();
  }
  if (sec.labelLines.some(l => /Walk the Store Date/i.test(l))) return 'GEO CHECK';
  if (sec.labelLines.some(l => /Total Result/i.test(l))) return 'TOTAL';
  if (sec.labelLines.some(l => /Type your Name/i.test(l))) return 'CONFIRMATION & SIGNATURE';
  return '';
}

export const walkTheStoreProfile = {
  modulePath: WALK_THE_STORE_MODULE_PATH,
  photoMode: WALK_THE_STORE_DEFAULT_PHOTO_MODE,
  verifyHints: WALK_THE_STORE_VERIFY_HINTS,
  sectionTitleResolver: resolveWalkTheStoreSectionTitle,
};
