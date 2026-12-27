/**
 * Reusable form profile registry.
 * Add sub-module-specific profiles here without coupling them to DynamicFormEngine.
 */

import { walkTheStoreProfile } from './walk_the_store_profile.mjs';

export const FORM_PROFILES = {
  default: {
    name: 'default',
    photoMode: 'gallery',
    verifyHints: undefined,
    sectionTitleResolver: undefined,
  },
  walk_the_store: {
    name: 'walk_the_store',
    photoMode: walkTheStoreProfile.photoMode,
    verifyHints: walkTheStoreProfile.verifyHints,
    sectionTitleResolver: walkTheStoreProfile.sectionTitleResolver,
  },
};

export function getFormProfile(name = 'default') {
  const key = String(name || 'default').trim().toLowerCase();
  return FORM_PROFILES[key] || FORM_PROFILES.default;
}
