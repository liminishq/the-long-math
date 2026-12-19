import { createHash } from "node:crypto";
import path from "node:path";
import { validateNormalizedDataset } from "./validation.mjs";
import { readJson } from "./io.mjs";

export function payloadContentFingerprint(payload) {
  const clone = structuredClone(payload);
  delete clone.validation;
  return createHash("sha256").update(JSON.stringify(clone)).digest("hex");
}

/** Calculator exports carry volatile build timestamps that must not rotate content fingerprints. */
export function calculatorExportContentFingerprint(payload) {
  const clone = structuredClone(payload);
  delete clone.validation;
  delete clone.generatedAt;
  return createHash("sha256").update(JSON.stringify(clone)).digest("hex");
}

export function attachValidationStamp(payload) {
  const validation = validateNormalizedDataset(payload);
  const contentFingerprint = payloadContentFingerprint(payload);
  payload.validation = {
    ...validation,
    contentFingerprint,
    validatedAt: new Date().toISOString(),
  };
  return validation;
}

/**
 * Returns whether a canonical dataset may be copied to public exports.
 * Re-validates at export time and requires the stamped fingerprint to match current content.
 */
export async function assertDerivedParentConsistency(payload, normalizedDir) {
  const binding = payload.derivedFromDataset;
  if (!binding?.id) {
    return { ok: true };
  }
  let parent;
  try {
    parent = await readJson(path.join(normalizedDir, `${binding.id}.json`));
  } catch {
    return { ok: false, reason: "parent_missing", parentId: binding.id };
  }
  if (!parent.validation?.ok || !parent.validation?.contentFingerprint) {
    return { ok: false, reason: "parent_not_validated", parentId: binding.id };
  }
  if (binding.contentFingerprint !== parent.validation.contentFingerprint) {
    return {
      ok: false,
      reason: "stale_derived_parent_fingerprint",
      parentId: binding.id,
      recorded: binding.contentFingerprint,
      current: parent.validation.contentFingerprint,
    };
  }
  return { ok: true, parentId: binding.id };
}

export async function assessExportEligibility(payload, options = {}) {
  const normalizedDir = options.normalizedDir;
  const fresh = validateNormalizedDataset(payload);
  if (!fresh.ok) {
    return { eligible: false, reason: "validation_failed", fresh };
  }
  if (normalizedDir && payload.derivedFromDataset?.id) {
    const derivedCheck = await assertDerivedParentConsistency(payload, normalizedDir);
    if (!derivedCheck.ok) {
      return { eligible: false, reason: derivedCheck.reason, derivedCheck, fresh };
    }
  }
  const fingerprint = payloadContentFingerprint(payload);
  const stamped = payload.validation?.contentFingerprint;
  if (!stamped) {
    return { eligible: false, reason: "missing_validation_stamp", fresh };
  }
  if (stamped !== fingerprint) {
    return { eligible: false, reason: "stale_validation_stamp", fresh, fingerprint, stamped };
  }
  return { eligible: true, fresh, fingerprint };
}

/** @deprecated sync assess — use async assessExportEligibility with normalizedDir for derived datasets */
export function assessExportEligibilitySync(payload) {
  const fresh = validateNormalizedDataset(payload);
  if (!fresh.ok) {
    return { eligible: false, reason: "validation_failed", fresh };
  }
  const fingerprint = payloadContentFingerprint(payload);
  const stamped = payload.validation?.contentFingerprint;
  if (!stamped) {
    return { eligible: false, reason: "missing_validation_stamp", fresh };
  }
  if (stamped !== fingerprint) {
    return { eligible: false, reason: "stale_validation_stamp", fresh, fingerprint, stamped };
  }
  return { eligible: true, fresh, fingerprint };
}